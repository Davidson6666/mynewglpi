// The msinfo32 file (.nfo) over the API (2026-10-30): the agent sends the gzip of the file for ITS action, the team with `baixar_nfo` lists
// and downloads it (audited), nothing reaches the portal, odd bodies are refused without being expanded in memory, and what has
// expired is removed from the table and from the object store.
import { NFO_LIMITE_COMPACTADO_BYTES } from '@glpi/shared';
import { sql } from 'drizzle-orm';
import { randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { createGzip, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/cliente.js';
import { limparNfoVencidos } from '../src/agente/nfo-retencao.js';
import { AgenteFalso, IMPRESSAO_B, gerarCodigo } from './helpers/agente-falso.js';
import {
  criarAppTeste,
  get,
  ORIGEM,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import {
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  limparBanco,
  owner,
  sistema,
} from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({
    config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

const XML = `<?xml version="1.0"?>\n<MsInfo>${'<Category name="Resumo do sistema"><Data>Valor</Data></Category>'.repeat(40)}</MsInfo>\n`;
const GZ = gzipSync(Buffer.from(XML));

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let cliente: Cliente;
let maquina: Awaited<ReturnType<typeof criarMaquina>>;
let gestor: Cookies;
let agente: AgenteFalso;

const enviarEquipe = (
  cookies: Cookies,
  method: 'POST' | 'PUT',
  url: string,
  payload: object = {},
) => t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquina = await criarMaquina(cliente, { nome: 'PC-A' });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquina.id));
  expect((await agente.batimento()).statusCode).toBe(200);
  await enviarEquipe(gestor, 'PUT', `/api/clientes/${cliente.id}/acoes-remotas`, { ativas: true });
});

/** The team asks for the action and the agent receives it. Returns the id of the action. */
async function acaoEntregue(quem: AgenteFalso = agente, id: string = maquina.id) {
  const r = await enviarEquipe(gestor, 'POST', `/api/maquinas/${id}/acoes`, { acao: 'gerar_nfo' });
  expect(r.statusCode, r.body).toBe(201);
  const acaoId = r.json<{ id: string }>().id;
  expect((await quem.acoes()).json().acoes[0]?.id).toBe(acaoId);
  return acaoId;
}

const enviarNfo = (quem: AgenteFalso, acaoId: string, corpo: Buffer | string) =>
  quem.enviarNfo(acaoId, corpo);
const linhas = async () => (await owner.pool.query('select * from maquina_nfo')).rows;
const auditorias = async (acao: string) =>
  (await owner.pool.query('select * from auditoria where acao = $1', [acao])).rows;

describe('o fluxo completo: gerar, enviar, listar e baixar', () => {
  it('o agente envia, a equipe lista e baixa o XML exato, com os cabeçalhos seguros e o download na auditoria', async () => {
    const acaoId = await acaoEntregue();
    const r = await enviarNfo(agente, acaoId, GZ);
    expect(r.statusCode, r.body).toBe(201);
    const { id } = r.json<{ id: string }>();
    expect(await auditorias('nfo_recebido')).toHaveLength(1);

    const lista = (await get(t.app, `/api/maquinas/${maquina.id}/nfo`, gestor)).json<
      Array<Record<string, unknown>>
    >();
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({
      id,
      acaoId,
      tamanhoBytes: Buffer.byteLength(XML),
      tamanhoCompactadoBytes: GZ.length,
    });
    expect(JSON.stringify(lista)).not.toContain('chave');

    const baixado = await get(t.app, `/api/maquinas/${maquina.id}/nfo/${id}/arquivo`, gestor);
    expect(baixado.statusCode).toBe(200);
    expect(baixado.body).toBe(XML);
    expect(baixado.headers['content-type']).toBe('application/octet-stream');
    expect(baixado.headers['content-disposition']).toMatch(
      /^attachment; filename="PC-A_\d{4}-\d{2}-\d{2}\.nfo"$/,
    );
    expect(baixado.headers['x-content-type-options']).toBe('nosniff');
    expect(baixado.headers['cache-control']).toBe('no-store');

    const [aud] = await auditorias('nfo_baixado');
    expect(aud).toMatchObject({
      entidade: 'maquinas',
      entidade_id: maquina.id,
      cliente_id: cliente.id,
    });
    expect(JSON.stringify(aud)).not.toContain('MsInfo');
  });

  it('o nome da máquina vira um nome de arquivo seguro (sem aspas, quebra de linha, barra nem ..)', async () => {
    await owner.pool.query('update maquinas set nome = $1 where id = $2', [
      'PC "A"\r\nX: y/../z',
      maquina.id,
    ]);
    const acaoId = await acaoEntregue();
    const { id } = (await enviarNfo(agente, acaoId, GZ)).json<{ id: string }>();
    const baixado = await get(t.app, `/api/maquinas/${maquina.id}/nfo/${id}/arquivo`, gestor);
    const cab = String(baixado.headers['content-disposition']);
    expect(cab).toMatch(/^attachment; filename="[A-Za-z0-9._-]+\.nfo"$/);
    expect(cab).not.toMatch(/[\r\n/\\]|\.\./);
  });
});

describe('o que o servidor recusa no envio', () => {
  it('o agente de outra máquina não envia o arquivo de uma ação que não é dele, e nada é gravado', async () => {
    const acaoId = await acaoEntregue();
    const m2 = await criarMaquina(cliente, { nome: 'PC-B' });
    const intruso = new AgenteFalso(t.app, IMPRESSAO_B);
    await intruso.registrarOuFalhar(await gerarCodigo(t.app, gestor, m2.id));
    const r = await enviarNfo(intruso, acaoId, GZ);
    expect(r.statusCode).toBe(404);
    expect(await linhas()).toHaveLength(0);
  });

  it('o segundo envio da mesma ação dá 409 e não cria outro arquivo', async () => {
    const acaoId = await acaoEntregue();
    expect((await enviarNfo(agente, acaoId, GZ)).statusCode).toBe(201);
    expect((await enviarNfo(agente, acaoId, GZ)).statusCode).toBe(409);
    expect(await linhas()).toHaveLength(1);
  });

  it('sem credencial do agente é 401', async () => {
    const acaoId = await acaoEntregue();
    const r = await t.app.inject({
      method: 'POST',
      url: `/api/agente/acoes/${acaoId}/nfo`,
      headers: { 'content-type': 'application/gzip' },
      payload: GZ,
    });
    expect(r.statusCode).toBe(401);
  });

  it('máquina desativada entre o pedido e o envio: 401 e nada gravado', async () => {
    const acaoId = await acaoEntregue();
    await owner.pool.query('update maquinas set ativo = false where id = $1', [maquina.id]);
    expect((await enviarNfo(agente, acaoId, GZ)).statusCode).toBe(401);
    expect(await linhas()).toHaveLength(0);
  });

  it('corpo que não é gzip, ou gzip que não é o XML do msinfo32, é recusado (400)', async () => {
    const acaoId = await acaoEntregue();
    expect((await enviarNfo(agente, acaoId, 'isto não é gzip')).statusCode).toBe(400);
    expect(
      (await enviarNfo(agente, acaoId, gzipSync(Buffer.from('só um texto, sem xml')))).statusCode,
    ).toBe(400);
    expect(
      (
        await enviarNfo(
          agente,
          acaoId,
          gzipSync(Buffer.from('<?xml version="1.0"?><html>x</html>')),
        )
      ).statusCode,
    ).toBe(400);
    expect(await linhas()).toHaveLength(0);
    // The action is still open: a good file is accepted afterwards.
    expect((await enviarNfo(agente, acaoId, GZ)).statusCode).toBe(201);
  });

  it('aceita o .nfo que o msinfo32 grava de verdade: UTF-16 LE com BOM (como no notebook, 2026-10-30)', async () => {
    const acaoId = await acaoEntregue();
    // Measured: the first bytes are FF FE 3C 00 3F 00 (BOM, then "<?" in UTF-16 LE). The UTF-8 check refused it with 400.
    const utf16 = Buffer.from('﻿' + XML, 'utf16le');
    expect(utf16.subarray(0, 2).toString('hex')).toBe('fffe');
    expect((await enviarNfo(agente, acaoId, gzipSync(utf16))).statusCode).toBe(201);
  });

  it('um gzip que expande acima de 256 MB (bomba) é recusado sem estourar a memória', async () => {
    const acaoId = await acaoEntregue();
    const comeco = Buffer.from('<?xml version="1.0"?>\n<MsInfo>');
    const bloco = Buffer.alloc(1024 * 1024, 0x20);
    const pedacos: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      const gz = createGzip();
      gz.on('data', (p: Buffer) => pedacos.push(p));
      gz.on('end', resolve);
      gz.on('error', reject);
      Readable.from(
        (function* () {
          yield comeco;
          for (let i = 0; i < 300; i++) yield bloco;
        })(),
      ).pipe(gz);
    });
    const bomba = Buffer.concat(pedacos);
    expect(bomba.length).toBeLessThan(2 * 1024 * 1024);
    const antes = process.memoryUsage().heapUsed;
    const r = await enviarNfo(agente, acaoId, bomba);
    expect(r.statusCode).toBe(400);
    expect(process.memoryUsage().heapUsed - antes).toBeLessThan(150 * 1024 * 1024);
    expect(await linhas()).toHaveLength(0);
  });

  it('um corpo acima de 64 MB compactado é recusado (413)', async () => {
    const acaoId = await acaoEntregue();
    const r = await enviarNfo(agente, acaoId, randomBytes(NFO_LIMITE_COMPACTADO_BYTES + 1024));
    expect(r.statusCode).toBe(413);
    expect(await linhas()).toHaveLength(0);
  });
});

describe('quem pode listar e baixar', () => {
  async function comArquivo() {
    const acaoId = await acaoEntregue();
    const { id } = (await enviarNfo(agente, acaoId, GZ)).json<{ id: string }>();
    return id;
  }
  const lista = (c: Cookies) => get(t.app, `/api/maquinas/${maquina.id}/nfo`, c);
  const baixar = (c: Cookies, id: string) =>
    get(t.app, `/api/maquinas/${maquina.id}/nfo/${id}/arquivo`, c);

  it('técnico sem a permissão recebe 403 e o cliente do portal "não encontrado", e nenhum recebe nada do arquivo', async () => {
    const id = await comArquivo();
    const semPermissao = (
      await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] })
    ).cookies;
    const portal = (
      await usuarioLogado(t.app, {
        perfis: ['cliente'],
        clientes: [cliente.id],
        unidades: [{ clienteId: cliente.id, unidadeId: cliente.unidadeId }],
      })
    ).cookies;
    for (const [quem, c] of [
      ['tecnico sem permissao', semPermissao],
      ['portal', portal],
    ] as const) {
      for (const [rota, r] of [
        ['lista', await lista(c)],
        ['download', await baixar(c, id)],
      ] as const) {
        expect(r.statusCode, `${quem} ${rota}: ${r.body}`).toBe(quem === 'portal' ? 404 : 403);
        expect(r.body).not.toContain('MsInfo');
      }
    }
  });

  it('técnico de outro cliente, mesmo com a permissão, recebe "não encontrado"', async () => {
    const id = await comArquivo();
    const outro = await criarCliente('Advocacia B');
    const tecnicoB = (
      await usuarioLogado(t.app, {
        perfis: ['tecnico'],
        carteira: [outro.id],
        individuais: [{ permissao: 'baixar_nfo', concedida: true }],
      })
    ).cookies;
    for (const r of [await lista(tecnicoB), await baixar(tecnicoB, id)]) {
      expect(r.statusCode).toBe(404);
      expect(r.body).not.toContain('MsInfo');
    }
  });

  it('o técnico da carteira COM a permissão lista e baixa; um id que não é daquela máquina dá 404', async () => {
    const id = await comArquivo();
    const tecnicoA = (
      await usuarioLogado(t.app, {
        perfis: ['tecnico'],
        carteira: [cliente.id],
        individuais: [{ permissao: 'baixar_nfo', concedida: true }],
      })
    ).cookies;
    expect((await lista(tecnicoA)).json()).toHaveLength(1);
    expect((await baixar(tecnicoA, id)).statusCode).toBe(200);
    expect((await baixar(tecnicoA, randomUUID())).statusCode).toBe(404);
    const m2 = await criarMaquina(cliente, { nome: 'PC-B' });
    expect(
      (await get(t.app, `/api/maquinas/${m2.id}/nfo/${id}/arquivo`, tecnicoA)).statusCode,
    ).toBe(404);
  });
});

describe('a retenção', () => {
  it('apaga a linha e o objeto do que venceu e deixa o que não venceu', async () => {
    const armazenamento = t.app.deps.anexos!.armazenamento;
    const a1 = await acaoEntregue();
    const velho = (await enviarNfo(agente, a1, GZ)).json<{ id: string }>().id;
    await agente.resultadoDaAcao(a1, { resultado: 'concluida', codigo: 'enviado' });
    const a2 = await acaoEntregue();
    const novo = (await enviarNfo(agente, a2, GZ)).json<{ id: string }>().id;
    const chaves = Object.fromEntries(
      (await linhas()).map((l: { id: string; chave_objeto: string }) => [l.id, l.chave_objeto]),
    );
    await owner.pool.query(
      "update maquina_nfo set expira_em = now() - interval '1 minute' where id = $1",
      [velho],
    );

    const n = await comoUsuario(sistema.db, null, async (tx) =>
      limparNfoVencidos(tx, (chave) => armazenamento.apagar(chave)),
    );
    expect(n).toBe(1);
    expect((await linhas()).map((l: { id: string }) => l.id)).toEqual([novo]);
    await expect(armazenamento.ler(chaves[velho]!)).rejects.toThrow();
    expect((await armazenamento.ler(chaves[novo]!)).length).toBe(GZ.length);
  });

  it('se o objeto não puder ser apagado, a linha fica para a próxima rodada', async () => {
    const a1 = await acaoEntregue();
    const id = (await enviarNfo(agente, a1, GZ)).json<{ id: string }>().id;
    await owner.pool.query(
      "update maquina_nfo set expira_em = now() - interval '1 minute' where id = $1",
      [id],
    );
    const n = await comoUsuario(sistema.db, null, (tx) =>
      limparNfoVencidos(tx, async () => {
        throw new Error('armazenamento fora do ar');
      }),
    );
    expect(n).toBe(0);
    expect(await linhas()).toHaveLength(1);
    void sql;
  });
});
