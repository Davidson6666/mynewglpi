// The GLPI converter (scripts/glpi-para-importacao.mjs): what it writes must pass the real import screen without errors, and the
// rules for customer, tags and the output folder hold. Fictitious data only.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clientes, maquinas, maquinaTags, tags } from '../src/db/schema.js';
import { criarAppTeste, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import { encerrarConexoes, limparBanco, owner } from './helpers/db.js';

const SCRIPT = fileURLToPath(new URL('../../../scripts/glpi-para-importacao.mjs', import.meta.url));
const EXPORTACAO = [
  '"Nome";"Entidade";"Tipo";"Sistema Operativo - Nome";"Grupo";',
  '"RECEP-01";"EMPRESA";"Desktop";"Microsoft Windows 10 Pro";"Amor Saúde Cm";',
  '"NOTE-01";"EMPRESA";"Notebook";"Microsoft Windows 11 Pro";"";',
  '"Servidor";"EMPRESA";"Tower";"Microsoft Windows Server 2012 R2 Standard";"CART GIDEON";',
  '"BALCAO-01";"EMPRESA";"Desktop";"Windows";"CART. MELLO";',
  '"BALCAO-01";"EMPRESA";"Desktop";"Windows";"CART. MELLO";',
  '"X-01";"EMPRESA";"Unknown";"";"Grupo Desconhecido";',
  '',
].join('\r\n');

let t: AppTeste;
let pasta: string;
beforeAll(async () => {
  t = await criarAppTeste();
  pasta = mkdtempSync(join(tmpdir(), 'glpi-conversor-'));
  writeFileSync(join(pasta, 'glpi.csv'), EXPORTACAO);
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

const converter = () =>
  execFileSync('node', [SCRIPT, join(pasta, 'glpi.csv'), join(pasta, 'saida')], {
    encoding: 'utf8',
  });
const arquivo = (tipo: string, nome: string) => ({
  tipo,
  nomeArquivo: nome,
  conteudoBase64: readFileSync(join(pasta, 'saida', nome)).toString('base64'),
});

describe('conversor da exportação do GLPI', () => {
  it('gera as três planilhas, avisa do nome repetido e do grupo sem cliente, e deixa de fora o que não tem cliente', () => {
    const saida = converter();
    expect(saida).toContain('5 máquinas em 3 clientes');
    expect(saida).toMatch(/AVISO: Nome repetido em CART-MELLO: "balcao-01" aparece 2 vezes/);
    expect(saida).toMatch(/AVISO: "X-01": o grupo "Grupo Desconhecido" não tem cliente definido/);
  });

  it('o que ele escreve passa pela tela de importação sem erro, na ordem clientes, unidades, máquinas, com as etiquetas certas', async () => {
    converter();
    const { cookies } = await usuarioLogado(t.app, { perfis: ['gestor'] });
    for (const [tipo, nome] of [
      ['clientes', '1-clientes.csv'],
      ['unidades', '2-unidades.csv'],
      ['maquinas', '3-maquinas.csv'],
    ] as const) {
      const previa = await post(t.app, '/api/importacao/previa', arquivo(tipo, nome), cookies);
      expect(previa.json(), tipo).toMatchObject({ comErro: 0, erros: [] });
      const r = await post(t.app, '/api/importacao/confirmar', arquivo(tipo, nome), cookies);
      expect(r.json(), tipo).toMatchObject({ comErro: 0 });
    }
    const cs = await owner.db.select().from(clientes);
    expect(cs.map((c) => c.codigoCliente).sort()).toEqual([
      'AMOR-SAUDE',
      'CART-GIDEON',
      'CART-MELLO',
    ]);
    const ms = await owner.db.select().from(maquinas);
    expect(ms).toHaveLength(5);
    const nomeTag = new Map((await owner.db.select().from(tags)).map((x) => [x.id, x.nome]));
    const tagsDe = async (nome: string) =>
      (await owner.db.select().from(maquinaTags))
        .filter((x) => x.maquinaId === ms.find((m) => m.nome === nome)!.id)
        .map((x) => nomeTag.get(x.tagId))
        .sort();
    // No group goes to AMOR-SAUDE and is marked for review; a server is marked as one; "Unknown" gets no kind.
    expect(await tagsDe('NOTE-01')).toEqual(['Importado do GLPI', 'Notebook', 'Revisar cliente']);
    expect(await tagsDe('Servidor')).toEqual(['Desktop', 'Importado do GLPI', 'Servidor']);
    expect(await tagsDe('RECEP-01')).toEqual(['Desktop', 'Importado do GLPI']);
  });

  it('recusa gravar dentro do projeto (os dados são de clientes)', () => {
    mkdirSync(join(pasta, 'x'), { recursive: true });
    const r = spawnSync(
      'node',
      [
        SCRIPT,
        join(pasta, 'glpi.csv'),
        fileURLToPath(new URL('../../../tmp-saida', import.meta.url)),
      ],
      {
        encoding: 'utf8',
      },
    );
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('dentro do projeto');
  });
});
