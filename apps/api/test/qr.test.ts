// Stage 6 (docs/etapa-6.md, "QR code por máquina"; D7; critérios 12, 13 e 14): the code carries one address and nothing about the machine;
// scanning it needs a login; a person who may not see the machine gets the answer of an unknown code; making a new code stops the old
// one and goes to the audit.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, maquinaQr, maquinas } from '../src/db/schema.js';
import {
  ORIGEM,
  criarAppTeste,
  get,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

let a: Awaited<ReturnType<typeof criarCliente>>;
let maq: Awaited<ReturnType<typeof criarMaquina>>;
let tecnico: Awaited<ReturnType<typeof usuarioLogado>>;
let gestor: Cookies;
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  maq = await criarMaquina(a, {
    nome: 'RECEPCAO-SECRETA-01',
    serial: 'SERIAL-SECRETO-777',
    anydeskId: '555123456',
    ipInterno: '10.20.30.40',
  });
  tecnico = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

const gerar = (cookies: Cookies, id = maq.id) =>
  t.app.inject({
    method: 'POST',
    url: `/api/maquinas/${id}/qr`,
    cookies,
    headers: { origin: ORIGEM },
    payload: {},
  });

const tokenDe = (url: string) => url.split('/m/')[1]!;

const clienteDoPortal = (c = a) =>
  usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [c.id],
    unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
  });

describe('o que o QR code carrega (critério 12)', () => {
  it('só o endereço do sistema e um código aleatório de 22 letras: nada da máquina, do cliente, da rede ou do serial', async () => {
    const r = await gerar(tecnico.cookies);
    expect(r.statusCode).toBe(201);
    const { url, versao } = r.json<{ url: string; versao: number }>();
    expect(versao).toBe(1);
    expect(url).toMatch(/^http:\/\/localhost:5173\/m\/[A-Za-z0-9_-]{22}$/);
    for (const proibido of [
      maq.id,
      maq.nome,
      'SERIAL-SECRETO',
      '555123456',
      '10.20.30.40',
      'Hospital',
      a.codigoCliente,
      a.id,
    ]) {
      expect(url, proibido).not.toContain(proibido);
    }
    // Two machines never share a code, and a code is not derived from the machine.
    const outra = await criarMaquina(a);
    const r2 = await gerar(tecnico.cookies, outra.id);
    expect(tokenDe(r2.json<{ url: string }>().url)).not.toBe(tokenDe(url));
  });

  it('a equipe vê o código atual na ficha; antes de gerar, não há nenhum', async () => {
    const antes = await get(t.app, `/api/maquinas/${maq.id}/qr`, tecnico.cookies);
    expect(antes.statusCode).toBe(200);
    expect(antes.json()).toBeNull();
    const g = (await gerar(tecnico.cookies)).json<{ url: string }>();
    const depois = await get(t.app, `/api/maquinas/${maq.id}/qr`, tecnico.cookies);
    expect(depois.json()).toMatchObject({ url: g.url, versao: 1 });
  });
});

describe('ler o código exige login e a permissão sobre a máquina (critério 13)', () => {
  it('sem login é 401, e nenhuma rota abre a máquina sem sessão', async () => {
    const { url } = (await gerar(tecnico.cookies)).json<{ url: string }>();
    const r = await get(t.app, `/api/qr/${tokenDe(url)}`);
    expect(r.statusCode).toBe(401);
    expect(r.body).not.toContain(maq.id);
  });

  it('com login: a equipe vai para a ficha da equipe e o cliente da unidade para a página do portal', async () => {
    const { url } = (await gerar(tecnico.cookies)).json<{ url: string }>();
    const eq1 = await get(t.app, `/api/qr/${tokenDe(url)}`, tecnico.cookies);
    expect(eq1.json()).toEqual({ maquinaId: maq.id, area: 'equipe' });
    const cliente = await clienteDoPortal();
    const c1 = await get(t.app, `/api/qr/${tokenDe(url)}`, cliente.cookies);
    expect(c1.json()).toEqual({ maquinaId: maq.id, area: 'portal' });
  });

  it('quem não pode ver a máquina recebe exatamente a resposta de um código que nunca existiu', async () => {
    const { url } = (await gerar(tecnico.cookies)).json<{ url: string }>();
    const desconhecido = await get(t.app, '/api/qr/AAAAAAAAAAAAAAAAAAAAAA', tecnico.cookies);
    expect(desconhecido.statusCode).toBe(404);
    const outro = await criarCliente('Advocacia B');
    const foraDaCarteira = await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [outro.id],
    });
    const semUnidade = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id] });
    const deOutroCliente = await clienteDoPortal(outro);
    for (const quem of [foraDaCarteira, semUnidade, deOutroCliente]) {
      const r = await get(t.app, `/api/qr/${tokenDe(url)}`, quem.cookies);
      expect(r.statusCode).toBe(404);
      expect(r.body).toBe(desconhecido.body);
      expect(r.body).not.toContain(maq.id);
    }
  });

  it('uma máquina que ainda aguarda a aprovação da equipe não abre para o cliente', async () => {
    const { url } = (await gerar(tecnico.cookies)).json<{ url: string }>();
    await owner.pool.query(`update maquinas set pendente_aprovacao = true where id = $1`, [maq.id]);
    const cliente = await clienteDoPortal();
    expect((await get(t.app, `/api/qr/${tokenDe(url)}`, cliente.cookies)).statusCode).toBe(404);
    expect((await get(t.app, `/api/qr/${tokenDe(url)}`, tecnico.cookies)).statusCode).toBe(200);
  });

  it('um código fora do formato é recusado em português', async () => {
    const r = await get(t.app, '/api/qr/curto', tecnico.cookies);
    expect(r.statusCode).toBe(400);
    expect(r.body).not.toMatch(/Invalid|expected/i);
  });
});

describe('fazer um código novo (critério 14)', () => {
  it('o código antigo para de funcionar na hora, o novo funciona, e cada geração fica na auditoria sem o código', async () => {
    const primeiro = (await gerar(tecnico.cookies)).json<{ url: string }>();
    const segundo = await gerar(gestor);
    expect(segundo.statusCode).toBe(200);
    const novo = segundo.json<{ url: string; versao: number }>();
    expect(novo.versao).toBe(2);
    expect(tokenDe(novo.url)).not.toBe(tokenDe(primeiro.url));
    expect((await get(t.app, `/api/qr/${tokenDe(primeiro.url)}`, tecnico.cookies)).statusCode).toBe(
      404,
    );
    expect((await get(t.app, `/api/qr/${tokenDe(novo.url)}`, tecnico.cookies)).statusCode).toBe(
      200,
    );
    const [linha] = await owner.db.select().from(maquinaQr).where(eq(maquinaQr.maquinaId, maq.id));
    expect(linha).toMatchObject({ versao: 2, token: tokenDe(novo.url) });
    const registros = (await owner.db.select().from(auditoria)).filter(
      (x) => x.acao === 'maquina_alterada' && JSON.stringify(x.detalhes ?? {}).includes('qr_code'),
    );
    expect(registros).toHaveLength(2);
    expect(registros.every((x) => x.entidadeId === maq.id && x.clienteId === a.id)).toBe(true);
    expect(JSON.stringify(registros)).not.toContain(tokenDe(primeiro.url));
    expect(JSON.stringify(registros)).not.toContain(tokenDe(novo.url));
  });

  it('quem não pode editar máquinas não gera; o cliente e o técnico fora da carteira recebem 404', async () => {
    const cliente = await clienteDoPortal();
    expect((await gerar(cliente.cookies)).statusCode).toBe(404);
    const outro = await criarCliente('Advocacia B');
    const fora = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [outro.id] });
    expect((await gerar(fora.cookies)).statusCode).toBe(404);
    expect(await owner.db.select().from(maquinaQr)).toHaveLength(0);
    void maquinas;
  });
});
