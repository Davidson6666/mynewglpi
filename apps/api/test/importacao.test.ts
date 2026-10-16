import { TIPOS_IMPORTACAO } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, clientes, maquinaTags, maquinas, setores, unidades } from '../src/db/schema.js';
import { PASTA_MODELOS } from '../src/importacao/gerar-modelos.js';
import { decodificar, lerCsv } from '../src/importacao/leitura.js';
import { modeloCsv } from '../src/importacao/modelos.js';
import { criarAppTeste, get, post, usuarioLogado, type Cookies } from './helpers/app.js';
import {
  criarCliente,
  criarMaquina,
  criarSetor,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

let app: FastifyInstance;

beforeAll(async () => {
  ({ app } = await criarAppTeste());
});
afterAll(async () => {
  await app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

const arquivo = (
  tipo: string,
  texto: string,
  nomeArquivo = `${tipo}.csv`,
  codificacao: BufferEncoding = 'utf8',
) => ({
  tipo,
  nomeArquivo,
  conteudoBase64: Buffer.from(texto, codificacao).toString('base64'),
});

async function gestor(): Promise<Cookies> {
  return (await usuarioLogado(app, { perfis: ['gestor'] })).cookies;
}

describe('CSV reading', () => {
  it('handles quotes, escaped quotes, line breaks in cells and both separators', () => {
    expect(lerCsv('a;b\r\n"x;1";"diz ""oi"""\n"linha\nquebrada";z\n')).toEqual([
      ['a', 'b'],
      ['x;1', 'diz "oi"'],
      ['linha\nquebrada', 'z'],
    ]);
    expect(lerCsv('a,b\n1,"2,5"')).toEqual([
      ['a', 'b'],
      ['1', '2,5'],
    ]);
  });

  it('reads UTF-8 with BOM and Windows-1252 (Excel in Portuguese)', () => {
    expect(decodificar(Buffer.from('﻿Recepção', 'utf8'))).toBe('Recepção');
    expect(decodificar(Buffer.from([0x52, 0x65, 0x63, 0x65, 0x70, 0xe7, 0xe3, 0x6f]))).toBe(
      'Recepção',
    );
  });

  it('templates in docs are in sync with the API', () => {
    for (const t of TIPOS_IMPORTACAO) {
      expect(readFileSync(`${PASTA_MODELOS}/modelo-${t}.csv`, 'utf8')).toBe(modeloCsv(t));
    }
  });
});

describe('import flow (criterion 10)', () => {
  const planilhaClientes = [
    'Código do Cliente;Razão Social;Nome Fantasia;CNPJ;Endereço',
    'HOSP-01;Hospital Exemplo;Hospital;11.222.333/0001-81;Rua A, 1',
    'ADV-01;Advocacia Exemplo;;11.222.333/0001-82;',
    ';Sem Código;;;',
    'HOSP-01;Duplicado na planilha;;;',
    'CLIN-01;Clínica Exemplo;;;',
  ].join('\r\n');

  it('the preview writes nothing and lists errors per row in Portuguese', async () => {
    const cookies = await gestor();
    const r = await post(
      app,
      '/api/importacao/previa',
      arquivo('clientes', planilhaClientes),
      cookies,
    );
    expect(r.statusCode).toBe(200);
    const p = r.json();
    expect(p).toMatchObject({ total: 5, validas: 2, comErro: 3 });
    expect(p.erros.map((e: { linha: number }) => e.linha)).toEqual([3, 4, 5]);
    expect(p.erros[0].mensagens).toEqual(['cnpj: CNPJ inválido. Confira os números.']);
    expect(p.erros[2].mensagens).toEqual(['codigo_cliente: código repetido nesta planilha.']);
    expect(await owner.db.select().from(clientes)).toEqual([]);
    expect(
      await owner.db.select().from(auditoria).where(eq(auditoria.acao, 'importacao_realizada')),
    ).toEqual([]);
  });

  it('confirmation imports the valid rows, skips the others and audits the import', async () => {
    const cookies = await gestor();
    const r = await post(
      app,
      '/api/importacao/confirmar',
      arquivo('clientes', planilhaClientes, 'clientes-loja.csv'),
      cookies,
    );
    expect(r.json()).toEqual({ importadas: 2, comErro: 3 });
    const codigos = (await owner.db.select().from(clientes)).map((c) => c.codigoCliente).sort();
    expect(codigos).toEqual(['CLIN-01', 'HOSP-01']);
    const [a] = await owner.db
      .select()
      .from(auditoria)
      .where(eq(auditoria.acao, 'importacao_realizada'));
    expect(a?.detalhes).toEqual({
      importacao: {
        tipo: 'clientes',
        arquivo: 'clientes-loja.csv',
        linhas_importadas: 2,
        linhas_com_erro: 3,
      },
    });
    expect(a?.usuarioId).toBeTruthy();
  });

  it('imports units, sectors and machines referenced by customer code and names', async () => {
    const c = await criarCliente('Hospital');
    const [cli] = await owner.db.select().from(clientes).where(eq(clientes.id, c.id));
    const codigo = cli!.codigoCliente;
    await criarMaquina(c, { patrimonio: 'PAT-EXISTE' });
    const cookies = await gestor();

    const un = await post(
      app,
      '/api/importacao/confirmar',
      arquivo('unidades', `codigo_cliente;nome\n${codigo};Filial Norte\nNAOEXISTE;Filial\n`),
      cookies,
    );
    expect(un.json()).toEqual({ importadas: 1, comErro: 1 });

    const se = await post(
      app,
      '/api/importacao/confirmar',
      arquivo(
        'setores',
        `codigo_cliente;unidade;nome\n${codigo};filial norte;Financeiro\n${codigo};Inexistente;X\n`,
      ),
      cookies,
    );
    expect(se.json()).toEqual({ importadas: 1, comErro: 1 });

    const csvMaquinas = [
      'codigo_cliente;unidade;setor;nome;patrimonio;serial;usuario_atual;sistema_operacional;ip_interno;anydesk_id;garantia_ate;nota_fiscal;tags',
      `${codigo};Filial Norte;Financeiro;FIN-01;PAT-1;SN-1;ana;Windows 11;192.168.0.10;123 456 789;31/12/2027;NF-1;"Financeiro, Impressora"`,
      `${codigo};Filial Norte;;FIN-02;PAT-1;;;;;;;;`,
      `${codigo};Filial Norte;;FIN-03;PAT-EXISTE;;;;;;;;`,
      `${codigo};Filial Norte;;FIN-04;;;;;999.0.0.1;;31/02/2027;;`,
      `${codigo};Filial Norte;Setor X;FIN-05;;;;;;;;;`,
    ].join('\n');
    const previa = (
      await post(app, '/api/importacao/previa', arquivo('maquinas', csvMaquinas), cookies)
    ).json();
    expect(previa).toMatchObject({ total: 5, validas: 1, comErro: 4 });
    const porLinha = Object.fromEntries(
      previa.erros.map((e: { linha: number; mensagens: string[] }) => [e.linha, e.mensagens]),
    );
    expect(porLinha[3]).toEqual(['patrimonio: repetido nesta planilha.']);
    expect(porLinha[4]).toEqual([
      'patrimonio: já existe uma máquina com este valor neste cliente.',
    ]);
    expect(porLinha[5]).toEqual(
      expect.arrayContaining([
        'garantia_ate: use o formato dd/mm/aaaa.',
        'ip_interno: IP inválido. Exemplo: 192.168.0.10.',
      ]),
    );
    expect(porLinha[6]).toEqual(['setor: "Setor X" não encontrado na unidade Filial Norte.']);
    expect(await owner.db.select().from(maquinas).where(eq(maquinas.nome, 'FIN-01'))).toEqual([]);

    expect(
      (
        await post(app, '/api/importacao/confirmar', arquivo('maquinas', csvMaquinas), cookies)
      ).json(),
    ).toEqual({
      importadas: 1,
      comErro: 4,
    });
    const [m] = await owner.db.select().from(maquinas).where(eq(maquinas.nome, 'FIN-01'));
    expect(m).toMatchObject({
      anydeskId: '123456789',
      garantiaAte: '2027-12-31',
      ipInterno: '192.168.0.10',
    });
    const [setor] = await owner.db.select().from(setores).where(eq(setores.nome, 'Financeiro'));
    expect(m?.setorId).toBe(setor?.id);
    expect(
      await owner.db.select().from(maquinaTags).where(eq(maquinaTags.maquinaId, m!.id)),
    ).toHaveLength(2);
    expect(
      (await owner.db.select().from(unidades).where(eq(unidades.clienteId, c.id))).length,
    ).toBe(2);
  });

  it('rejects files that are not CSV, XLSX for now, missing columns and more than 5,000 rows', async () => {
    const cookies = await gestor();
    const txt = await post(
      app,
      '/api/importacao/previa',
      arquivo('clientes', 'a;b', 'lista.txt'),
      cookies,
    );
    expect(txt.statusCode).toBe(415);
    const xlsx = await post(
      app,
      '/api/importacao/previa',
      {
        tipo: 'clientes',
        nomeArquivo: 'lista.xlsx',
        conteudoBase64: Buffer.from('PK\u0003\u0004xx').toString('base64'),
      },
      cookies,
    );
    expect(xlsx.statusCode).toBe(415);
    expect(xlsx.json().mensagem).toMatch(/xlsx/i);
    const colunas = await post(
      app,
      '/api/importacao/previa',
      arquivo('clientes', 'nome\nx'),
      cookies,
    );
    expect(colunas.json().mensagem).toMatch(/codigo_cliente, razao_social/);
    const grande = `codigo_cliente;razao_social\n${Array.from({ length: 5001 }, (_, i) => `C${i};Cliente ${i}`).join('\n')}`;
    const limite = await post(app, '/api/importacao/previa', arquivo('clientes', grande), cookies);
    expect(limite.statusCode).toBe(400);
    expect(limite.json().mensagem).toMatch(/5000/);
  });

  it('a technician cannot import nor download templates', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico_amplo'] });
    expect(
      (await post(app, '/api/importacao/previa', arquivo('clientes', 'a'), cookies)).statusCode,
    ).toBe(403);
    expect((await get(app, '/api/importacao/modelos/clientes', cookies)).statusCode).toBe(403);
  });

  it('downloads the template as CSV', async () => {
    const r = await get(app, '/api/importacao/modelos/maquinas', await gestor());
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.headers['content-disposition']).toContain('modelo-maquinas.csv');
    expect(r.body).toContain('codigo_cliente;unidade;setor;nome');
  });

  it('a 5,000-row machine import completes within the request', async () => {
    const c = await criarCliente();
    await criarSetor(c);
    const [cli] = await owner.db.select().from(clientes).where(eq(clientes.id, c.id));
    const [un] = await owner.db.select().from(unidades).where(eq(unidades.id, c.unidadeId));
    const linhas = Array.from(
      { length: 5000 },
      (_, i) => `${cli!.codigoCliente};${un!.nome};Recepção;PC-${i};P${i};S${i};;;;;;;Lote`,
    );
    const csv = `codigo_cliente;unidade;setor;nome;patrimonio;serial;usuario_atual;sistema_operacional;ip_interno;anydesk_id;garantia_ate;nota_fiscal;tags\n${linhas.join('\n')}`;
    const inicio = performance.now();
    const r = await post(
      app,
      '/api/importacao/confirmar',
      arquivo('maquinas', csv),
      await gestor(),
    );
    expect(r.json()).toEqual({ importadas: 5000, comErro: 0 });
    expect(performance.now() - inicio).toBeLessThan(30_000);
  }, 60_000);
});
