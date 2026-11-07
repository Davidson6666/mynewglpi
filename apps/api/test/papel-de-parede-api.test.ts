// The wallpaper in the API (David, 2026-11-06): upload of the picture (checked, cleaned and kept per customer), the request of the action
// for one machine and for a batch, and the download of the picture by the agent of the machine that was handed the action.
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EICAR } from '../src/anexos/scanner.js';
import { AgenteFalso, IMPRESSAO_B, gerarCodigo } from './helpers/agente-falso.js';
import { fotoComGps, MODELO } from './helpers/anexos.js';
import {
  criarAppTeste,
  enviarArquivo,
  ORIGEM,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
let desligado: AppTeste;
beforeAll(async () => {
  const config = {
    LIMITE_PUBLICO_POR_MIN: 5000,
    LIMITE_AGENTE_POR_MIN: 5000,
    LIMITE_API_POR_MIN: 5000,
  };
  // The wallpaper has its own switch (David, 2026-11-07): it works with the attachments OFF, and the attachments being ON does not turn it on.
  t = await criarAppTeste({
    envioAnexos: false,
    config: { ...config, PAPEL_DE_PAREDE_ENVIO_ATIVO: 'true' },
  });
  desligado = await criarAppTeste({
    envioAnexos: true,
    config: { ...config, PAPEL_DE_PAREDE_ENVIO_ATIVO: 'false' },
  });
});
afterAll(async () => {
  await t.app.close();
  await desligado.app.close();
  await encerrarConexoes();
});

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const grande = (largura: number, altura: number, formato: 'jpeg' | 'png' = 'png') =>
  sharp({ create: { width: largura, height: altura, channels: 3, background: '#246' } })
    .toFormat(formato)
    .toBuffer();

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let maquinaA1: { id: string };
let maquinaA2: { id: string };
let maquinaB: { id: string };
let gestor: { usuario: { id: string }; cookies: Cookies };
let tecnicoA: { usuario: { id: string }; cookies: Cookies };
let tecnicoSemPermissao: { usuario: { id: string }; cookies: Cookies };
let tecnicoB: { usuario: { id: string }; cookies: Cookies };
let clienteA: { usuario: { id: string }; cookies: Cookies };
let agenteA1: AgenteFalso;
let agenteB: AgenteFalso;

const enviarImagem = (
  cookies: Cookies | undefined,
  cliente: string,
  conteudo: Buffer,
  app: AppTeste = t,
) =>
  enviarArquivo(
    app.app,
    `/api/clientes/${cliente}/papeis-de-parede`,
    cookies,
    'papel.jpg',
    conteudo,
  );
const post = (cookies: Cookies, url: string, payload: object) =>
  t.app.inject({ method: 'POST', url, payload, cookies, headers: { origin: ORIGEM } });

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  maquinaA1 = await criarMaquina(a, { nome: 'PC-A1' });
  maquinaA2 = await criarMaquina(a, { nome: 'PC-A2' });
  maquinaB = await criarMaquina(b, { nome: 'PC-B' });
  await owner.pool.query('update clientes set acoes_remotas_ativas = true');
  gestor = await usuarioLogado(t.app, { perfis: ['gestor'] });
  tecnicoA = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [a.id],
    individuais: [{ permissao: 'executar_acoes_remotas', concedida: true }],
  });
  tecnicoSemPermissao = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  tecnicoB = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [b.id],
    individuais: [{ permissao: 'executar_acoes_remotas', concedida: true }],
  });
  clienteA = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
  });
  agenteA1 = new AgenteFalso(t.app);
  await agenteA1.registrarOuFalhar(await gerarCodigo(t.app, gestor.cookies, maquinaA1.id));
  expect((await agenteA1.batimento()).statusCode).toBe(200);
  agenteB = new AgenteFalso(t.app, IMPRESSAO_B);
  await agenteB.registrarOuFalhar(await gerarCodigo(t.app, gestor.cookies, maquinaB.id));
  expect((await agenteB.batimento()).statusCode).toBe(200);
  const agenteA2 = new AgenteFalso(t.app, 'c'.repeat(64));
  await agenteA2.registrarOuFalhar(await gerarCodigo(t.app, gestor.cookies, maquinaA2.id));
  expect((await agenteA2.batimento()).statusCode).toBe(200);
});

const conteudoGuardado = async (id: string) =>
  (
    await owner.pool.query(
      'select conteudo, sha256, tipo, tamanho from papeis_de_parede where id = $1',
      [id],
    )
  ).rows[0] as {
    conteudo: Buffer;
    sha256: string;
    tipo: string;
    tamanho: number;
  };

describe('enviar a imagem', () => {
  it('JPG e PNG viram a imagem do cliente, e a soma é a do que foi guardado (recodificado)', async () => {
    for (const formato of ['jpeg', 'png'] as const) {
      const r = await enviarImagem(gestor.cookies, a.id, await fotoComGps(formato));
      expect(r.statusCode, r.body).toBe(201);
      const corpo = r.json<{
        id: string;
        clienteId: string;
        sha256: string;
        tipo: string;
        tamanho: number;
      }>();
      expect(corpo.clienteId).toBe(a.id);
      expect(corpo.tipo).toBe(`image/${formato}`);
      const g = await conteudoGuardado(corpo.id);
      expect(corpo.sha256).toBe(sha(g.conteudo));
      expect(g.tamanho).toBe(g.conteudo.length);
    }
  });

  it('tira o EXIF (GPS e modelo do aparelho) do que fica guardado', async () => {
    const r = await enviarImagem(gestor.cookies, a.id, await fotoComGps('jpeg'));
    const g = await conteudoGuardado(r.json<{ id: string }>().id);
    const meta = await sharp(g.conteudo).metadata();
    expect(meta.exif).toBeUndefined();
    expect(g.conteudo.includes(MODELO)).toBe(false);
  });

  it('uma imagem maior que 3840x2160 sai reduzida, sem deformar', async () => {
    const r = await enviarImagem(gestor.cookies, a.id, await grande(6000, 3000));
    expect(r.statusCode, r.body).toBe(201);
    const meta = await sharp(
      (await conteudoGuardado(r.json<{ id: string }>().id)).conteudo,
    ).metadata();
    expect(meta.width).toBeLessThanOrEqual(3840);
    expect(meta.height).toBeLessThanOrEqual(2160);
    expect(Math.round(meta.width! / meta.height!)).toBe(2);
  });

  it('recusa o que não é JPG nem PNG, mesmo com nome .jpg, e o arquivo vazio', async () => {
    const texto = await enviarImagem(gestor.cookies, a.id, Buffer.from('isto não é uma imagem'));
    expect(texto.statusCode).toBe(400);
    expect(texto.json().mensagem).toMatch(/JPG ou PNG/);
    const gif = await enviarImagem(
      gestor.cookies,
      a.id,
      Buffer.from('GIF89a\u0001\u0000\u0001\u0000'),
    );
    expect(gif.statusCode).toBe(400);
    const webp = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
      .webp()
      .toBuffer();
    expect((await enviarImagem(gestor.cookies, a.id, webp)).statusCode).toBe(400);
    expect((await enviarImagem(gestor.cookies, a.id, Buffer.alloc(0))).statusCode).toBe(400);
    expect(
      (await owner.pool.query('select count(*)::int as n from papeis_de_parede')).rows[0].n,
    ).toBe(0);
  });

  it('recusa acima de 10 MB (413) e imagem com pixels demais (400)', async () => {
    const enorme = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.alloc(11 * 1024 * 1024, 1),
    ]);
    expect((await enviarImagem(gestor.cookies, a.id, enorme)).statusCode).toBe(413);
    const pixels = await grande(8000, 7000);
    expect((await enviarImagem(gestor.cookies, a.id, pixels)).statusCode).toBe(400);
  });

  it('o scanner recusa o que carrega o vírus de teste', async () => {
    const jpg = await fotoComGps('jpeg');
    const r = await enviarImagem(gestor.cookies, a.id, Buffer.concat([jpg, Buffer.from(EICAR)]));
    expect(r.statusCode).toBe(422);
    expect(r.json().mensagem).toMatch(/vírus|segurança/i);
    expect(
      (await owner.pool.query('select count(*)::int as n from papeis_de_parede')).rows[0].n,
    ).toBe(0);
  });

  it('só quem pode pedir ações e vê o cliente envia; o portal e o envio desligado não', async () => {
    const png = await fotoComGps('png');
    expect((await enviarImagem(tecnicoA.cookies, a.id, png)).statusCode).toBe(201);
    expect((await enviarImagem(tecnicoSemPermissao.cookies, a.id, png)).statusCode).toBe(403);
    expect((await enviarImagem(tecnicoB.cookies, a.id, png)).statusCode).toBe(404);
    // The portal never sees a team route: it answers as if it did not exist.
    expect((await enviarImagem(clienteA.cookies, a.id, png)).statusCode).toBe(404);
    expect((await enviarImagem(undefined, a.id, png)).statusCode).toBe(401);
    const off = await usuarioLogado(desligado.app, { perfis: ['gestor'] });
    expect((await enviarImagem(off.cookies, a.id, png, desligado)).statusCode).toBe(503);
  });
});

async function imagemDe(cliente: Cliente): Promise<string> {
  const r = await enviarImagem(gestor.cookies, cliente.id, await fotoComGps('jpeg'));
  return r.json<{ id: string }>().id;
}

describe('pedir a troca', () => {
  it('a máquina recebe a ação com imagem e estilo, e o agente baixa a imagem certa', async () => {
    const imagem = await imagemDe(a);
    const r = await post(tecnicoA.cookies, `/api/maquinas/${maquinaA1.id}/acoes`, {
      acao: 'papel_de_parede_aplicar',
      imagemId: imagem,
      estilo: 'ajustar',
    });
    expect(r.statusCode, r.body).toBe(201);
    const acaoId = r.json<{ id: string }>().id;

    // Not handed over yet: no picture.
    expect((await agenteA1.imagemDaAcao(acaoId)).statusCode).toBe(404);
    const recebida = (await agenteA1.acoes()).json<{
      acoes: { id: string; estilo: string; imagemSha256: string }[];
    }>().acoes[0]!;
    expect(recebida).toMatchObject({ id: acaoId, estilo: 'ajustar' });

    const baixada = await agenteA1.imagemDaAcao(acaoId);
    expect(baixada.statusCode).toBe(200);
    expect(baixada.headers['content-type']).toBe('image/jpeg');
    expect(sha(baixada.rawPayload)).toBe(recebida.imagemSha256);
    // Another customer's agent asking for the same action gets nothing.
    expect((await agenteB.imagemDaAcao(acaoId)).statusCode).toBe(404);
    // No credential: 401.
    const semCredencial = await t.app.inject({
      method: 'GET',
      url: `/api/agente/acoes/${acaoId}/imagem`,
    });
    expect(semCredencial.statusCode).toBe(401);
  });

  it('a imagem de OUTRO cliente é recusada com 409 e nada é gravado', async () => {
    const deB = await imagemDe(b);
    const r = await post(gestor.cookies, `/api/maquinas/${maquinaA1.id}/acoes`, {
      acao: 'papel_de_parede_aplicar',
      imagemId: deB,
      estilo: 'preencher',
    });
    expect(r.statusCode).toBe(409);
    expect(r.json().mensagem).toBe('Essa imagem não é deste cliente.');
    expect((await owner.pool.query('select count(*)::int as n from acoes_remotas')).rows[0].n).toBe(
      0,
    );
  });

  it('pedir sem imagem ou com estilo fora da lista é recusado em português', async () => {
    const r = await post(gestor.cookies, `/api/maquinas/${maquinaA1.id}/acoes`, {
      acao: 'papel_de_parede_aplicar',
    });
    expect(r.statusCode).toBe(400);
    const imagem = await imagemDe(a);
    const s = await post(gestor.cookies, `/api/maquinas/${maquinaA1.id}/acoes`, {
      acao: 'papel_de_parede_aplicar',
      imagemId: imagem,
      estilo: 'girar',
    });
    expect(s.statusCode).toBe(400);
  });

  it('ver o papel atual é uma ação sem parâmetro', async () => {
    const r = await post(tecnicoA.cookies, `/api/maquinas/${maquinaA1.id}/acoes`, {
      acao: 'papel_de_parede_ler',
    });
    expect(r.statusCode, r.body).toBe(201);
  });
});

describe('pedir em lote', () => {
  it('troca o papel de várias máquinas do cliente; uma recusa não para as outras', async () => {
    const imagem = await imagemDe(a);
    const r = await post(gestor.cookies, '/api/acoes-remotas/lote', {
      acao: 'papel_de_parede_aplicar',
      maquinaIds: [maquinaA1.id, maquinaA2.id, maquinaB.id],
      imagemId: imagem,
      estilo: 'centralizar',
    });
    expect(r.statusCode, r.body).toBe(200);
    const itens = r.json<{ itens: { maquinaId: string; ok: boolean; texto?: string }[] }>().itens;
    expect(itens.find((i) => i.maquinaId === maquinaA1.id)?.ok).toBe(true);
    expect(itens.find((i) => i.maquinaId === maquinaA2.id)?.ok).toBe(true);
    const recusada = itens.find((i) => i.maquinaId === maquinaB.id)!;
    expect(recusada.ok).toBe(false);
    expect(recusada.texto).toBe('Essa imagem não é deste cliente.');
    expect(
      (
        await owner.pool.query(
          'select count(*)::int as n from acoes_remotas where maquina_id = $1',
          [maquinaB.id],
        )
      ).rows[0].n,
    ).toBe(0);
  });

  it('o lote sem imagem é recusado, e o técnico só atinge as máquinas da própria carteira', async () => {
    expect(
      (
        await post(gestor.cookies, '/api/acoes-remotas/lote', {
          acao: 'papel_de_parede_aplicar',
          maquinaIds: [maquinaA1.id],
        })
      ).statusCode,
    ).toBe(400);
    const imagem = await imagemDe(a);
    const r = await post(tecnicoB.cookies, '/api/acoes-remotas/lote', {
      acao: 'papel_de_parede_aplicar',
      maquinaIds: [maquinaA1.id],
      imagemId: imagem,
      estilo: 'preencher',
    });
    expect(r.statusCode).toBe(200);
    expect(r.json<{ itens: { ok: boolean; motivo?: string }[] }>().itens[0]).toMatchObject({
      ok: false,
      motivo: 'sem_permissao',
    });
  });
});
