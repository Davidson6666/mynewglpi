// Many msinfo32 files in ONE zip (2026-10-30): the team marks files in the central list of a customer and downloads them together.
// The zip is built by hand in a stream (no library): the test opens it for real, reads the central directory, inflates every entry
// and checks the names, the contents and the CRC. Every file inside goes to the audit, as a single download does.
import { randomUUID } from 'node:crypto';
import { crc32, gzipSync, inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigo } from './helpers/agente-falso.js';
import {
  criarAppTeste,
  get,
  ORIGEM,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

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

const xmlDe = (rotulo: string) =>
  `<?xml version="1.0"?>\n<MsInfo>${`<Category name="${rotulo}"><Data>Valor</Data></Category>`.repeat(60)}</MsInfo>\n`;

const enviar = (cookies: Cookies, method: 'POST' | 'PUT', url: string, payload: object = {}) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
type Maquina = Awaited<ReturnType<typeof criarMaquina>>;
let cliente: Cliente;
let maquinas: Maquina[];
let agentes: AgenteFalso[];
let gestor: Cookies;

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  maquinas = [];
  agentes = [];
  for (const nome of ['PC-1', 'PC-2']) {
    const m = await criarMaquina(cliente, { nome });
    const a = new AgenteFalso(t.app);
    await a.registrarOuFalhar(await gerarCodigo(t.app, gestor, m.id));
    expect((await a.batimento()).statusCode).toBe(200);
    maquinas.push(m);
    agentes.push(a);
  }
  await enviar(gestor, 'PUT', `/api/clientes/${cliente.id}/acoes-remotas`, { ativas: true });
});

/** Asks for the file, the agent sends it and closes the action. Returns the id of the stored file. */
async function arquivoEnviado(i: number, xml: string): Promise<string> {
  const m = maquinas[i]!;
  const r = await enviar(gestor, 'POST', `/api/maquinas/${m.id}/acoes`, { acao: 'gerar_nfo' });
  const acaoId = r.json<{ id: string }>().id;
  expect((await agentes[i]!.acoes()).json().acoes[0]?.id).toBe(acaoId);
  const e = await agentes[i]!.enviarNfo(acaoId, gzipSync(Buffer.from(xml)));
  expect(e.statusCode, e.body).toBe(201);
  expect(
    (await agentes[i]!.resultadoDaAcao(acaoId, { resultado: 'concluida', codigo: 'enviado' }))
      .statusCode,
  ).toBe(200);
  return e.json<{ id: string }>().id;
}

const baixarZip = (cookies: Cookies, clienteId: string, ids: string[]) =>
  get(t.app, `/api/clientes/${clienteId}/nfo/zip?ids=${ids.join(',')}`, cookies);
const auditorias = async () =>
  (await owner.pool.query("select * from auditoria where acao = 'nfo_baixado'")).rows;

interface EntradaDoZip {
  nome: string;
  conteudo: Buffer;
  crcDeclarado: number;
}

/** A small reader of zip files, independent of the writer: end of central directory, central directory, local header, inflate. */
function lerZip(zip: Buffer): EntradaDoZip[] {
  let fim = -1;
  for (let i = zip.length - 22; i >= 0; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      fim = i;
      break;
    }
  }
  expect(fim, 'sem fim de diretório central').toBeGreaterThanOrEqual(0);
  const total = zip.readUInt16LE(fim + 10);
  let p = zip.readUInt32LE(fim + 16);
  const entradas: EntradaDoZip[] = [];
  for (let n = 0; n < total; n++) {
    expect(zip.readUInt32LE(p)).toBe(0x02014b50);
    const metodo = zip.readUInt16LE(p + 10);
    const crcDeclarado = zip.readUInt32LE(p + 16);
    const comprimido = zip.readUInt32LE(p + 20);
    const original = zip.readUInt32LE(p + 24);
    const tamNome = zip.readUInt16LE(p + 28);
    const tamExtra = zip.readUInt16LE(p + 30);
    const tamComentario = zip.readUInt16LE(p + 32);
    const deslocamento = zip.readUInt32LE(p + 42);
    const nome = zip.subarray(p + 46, p + 46 + tamNome).toString('utf8');
    expect(zip.readUInt32LE(deslocamento)).toBe(0x04034b50);
    const nomeLocal = zip.readUInt16LE(deslocamento + 26);
    const extraLocal = zip.readUInt16LE(deslocamento + 28);
    const inicio = deslocamento + 30 + nomeLocal + extraLocal;
    expect(metodo).toBe(8);
    const conteudo = inflateRawSync(zip.subarray(inicio, inicio + comprimido));
    expect(conteudo.length).toBe(original);
    entradas.push({ nome, conteudo, crcDeclarado });
    p += 46 + tamNome + tamExtra + tamComentario;
  }
  return entradas;
}

describe('zip de arquivos msinfo32', () => {
  it('junta os arquivos marcados num zip que abre de verdade, com o nome da máquina e o conteúdo exato', async () => {
    const xmls = [xmlDe('um'), xmlDe('dois')];
    const ids = [await arquivoEnviado(0, xmls[0]!), await arquivoEnviado(1, xmls[1]!)];
    const r = await baixarZip(gestor, cliente.id, ids);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['content-type']).toBe('application/zip');
    expect(r.headers['content-disposition']).toMatch(
      /^attachment; filename="[A-Za-z0-9._-]+\.zip"$/,
    );
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['cache-control']).toBe('no-store');

    const entradas = lerZip(r.rawPayload);
    expect(entradas).toHaveLength(2);
    const dia = /^PC-([12])_\d{4}-\d{2}-\d{2}\.nfo$/;
    for (const e of entradas) {
      const m = dia.exec(e.nome);
      expect(m, e.nome).not.toBeNull();
      expect(e.conteudo.toString()).toBe(xmls[Number(m![1]) - 1]);
      expect(e.crcDeclarado).toBe(crc32(e.conteudo));
    }
  });

  it('cada arquivo do zip vai para a auditoria como download, antes de entregar', async () => {
    const ids = [await arquivoEnviado(0, xmlDe('um')), await arquivoEnviado(1, xmlDe('dois'))];
    expect(await auditorias()).toHaveLength(0);
    expect((await baixarZip(gestor, cliente.id, ids)).statusCode).toBe(200);
    const aud = await auditorias();
    expect(aud).toHaveLength(2);
    expect(aud.map((a) => a.entidade_id).sort()).toEqual(maquinas.map((m) => m.id).sort());
    expect(aud.every((a) => a.cliente_id === cliente.id)).toBe(true);
    expect(JSON.stringify(aud)).not.toContain('MsInfo');
  });

  it('dois arquivos da mesma máquina no mesmo dia ficam com nomes diferentes dentro do zip', async () => {
    const ids = [await arquivoEnviado(0, xmlDe('um')), await arquivoEnviado(0, xmlDe('dois'))];
    const r = await baixarZip(gestor, cliente.id, ids);
    expect(r.statusCode, r.body).toBe(200);
    const nomes = lerZip(r.rawPayload).map((e) => e.nome);
    expect(new Set(nomes).size).toBe(2);
  });

  it('um id de outro cliente, ou que não existe, derruba o pedido inteiro sem entregar nem auditar nada', async () => {
    const meu = await arquivoEnviado(0, xmlDe('um'));
    const outro = await criarCliente('Hospital B');
    for (const ids of [[meu, randomUUID()]]) {
      expect((await baixarZip(gestor, cliente.id, ids)).statusCode).toBe(404);
    }
    // The same file asked through ANOTHER customer is not found either (no crossing).
    expect((await baixarZip(gestor, outro.id, [meu])).statusCode).toBe(404);
    expect(await auditorias()).toHaveLength(0);
  });

  it('lista vazia, repetida, grande demais ou com texto que não é id é recusada (400)', async () => {
    const meu = await arquivoEnviado(0, xmlDe('um'));
    const pedidos = [
      '',
      `${meu},${meu}`,
      Array.from({ length: 51 }, () => randomUUID()).join(','),
      'nao-e-uuid',
    ];
    for (const ids of pedidos) {
      const r = await get(t.app, `/api/clientes/${cliente.id}/nfo/zip?ids=${ids}`, gestor);
      expect(r.statusCode, ids).toBe(400);
    }
    expect(await auditorias()).toHaveLength(0);
  });

  it('exige a permissão baixar_nfo; o portal não baixa', async () => {
    const meu = await arquivoEnviado(0, xmlDe('um'));
    const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] }))
      .cookies;
    expect((await baixarZip(tecnico, cliente.id, [meu])).statusCode).toBeGreaterThanOrEqual(400);
    const portal = (
      await usuarioLogado(t.app, { perfis: ['cliente'], tipo: 'cliente', clientes: [cliente.id] })
    ).cookies;
    expect((await baixarZip(portal, cliente.id, [meu])).statusCode).toBeGreaterThanOrEqual(400);
    expect(await auditorias()).toHaveLength(0);
  });
});
