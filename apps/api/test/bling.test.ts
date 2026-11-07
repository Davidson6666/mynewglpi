// The Bling connector (David, 2026-11-07), against a fake Bling: OAuth with the client in the Basic header, tokens kept encrypted, a
// renewal that rotates the refresh token, a customer looked up by CNPJ, and NEVER a write to the account.
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LimitadorDoBling } from '../src/bling/cliente.js';
import { decifrar } from '../src/seguranca/tokens.js';
import {
  criarAppTeste,
  get,
  post,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import {
  BLING_CODIGO_BOM,
  BLING_ID,
  BLING_SEGREDO,
  CNPJ_NO_BLING,
  criarBlingFalso,
} from './helpers/bling-falso.js';
import { criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

const CHAVE = Buffer.alloc(32, 9).toString('base64url');
const REDIRECT = 'http://localhost:5173/api/bling/retorno';
const BLING = {
  LIMITE_PUBLICO_POR_MIN: 5000,
  BLING_ATIVO: 'true' as const,
  BLING_CLIENT_ID: BLING_ID,
  BLING_CLIENT_SECRET: BLING_SEGREDO,
  BLING_REDIRECT_URI: REDIRECT,
  SEGREDOS_CHAVE: CHAVE,
};

let falso = criarBlingFalso();
let t: AppTeste;
let desligado: AppTeste;
beforeAll(async () => {
  // The app asks the fake through a function that always points to the CURRENT fake (each test makes a new one).
  t = await criarAppTeste({
    config: BLING,
    blingFetch: ((...a: Parameters<typeof fetch>) => falso.fetch(...a)) as typeof fetch,
  });
  desligado = await criarAppTeste({ config: { LIMITE_PUBLICO_POR_MIN: 5000 } });
});
afterAll(async () => {
  await t.app.close();
  await desligado.app.close();
  await encerrarConexoes();
});

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let semCnpj: Cliente;
let admin: Cookies;
let adminId: string;
let gestor: Cookies;
let tecnico: Cookies;

async function conectar(cookies = admin): Promise<void> {
  const r = await post(t.app, '/api/bling/conectar', {}, cookies);
  expect(r.statusCode, r.body).toBe(200);
  const { url } = r.json<{ url: string }>();
  const state = new URL(url).searchParams.get('state') ?? '';
  const volta = await get(
    t.app,
    `/api/bling/retorno?code=${BLING_CODIGO_BOM}&state=${encodeURIComponent(state)}`,
    cookies,
  );
  expect(volta.statusCode, volta.body).toBe(302);
}

const consultar = (clienteId: string, cookies = gestor, app = t) =>
  post(app.app, `/api/clientes/${clienteId}/bling/consultar`, {}, cookies);

beforeEach(async () => {
  await limparBanco();
  falso = criarBlingFalso();
  a = await criarCliente('Hospital A');
  semCnpj = await criarCliente('Sem CNPJ');
  await owner.pool.query(`update clientes set cnpj = $1 where id = $2`, [CNPJ_NO_BLING, a.id]);
  const u = await usuarioLogado(t.app, { perfis: ['admin'] });
  admin = u.cookies;
  adminId = u.usuario.id;
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
});

describe('desligado (o padrão)', () => {
  it('diz que está desligado e recusa conectar e consultar', async () => {
    const estado = await get(desligado.app, '/api/bling/estado', gestor);
    expect(estado.json()).toMatchObject({ ativo: false, conectado: false });
    const c = await usuarioLogado(desligado.app, { perfis: ['admin'] });
    expect((await post(desligado.app, '/api/bling/conectar', {}, c.cookies)).statusCode).toBe(503);
    expect((await consultar(a.id, c.cookies, desligado)).statusCode).toBe(503);
    expect(falso.chamadas).toHaveLength(0);
  });
});

describe('conectar ao Bling', () => {
  it('só quem gerencia as configurações conecta (o técnico e o gestor não)', async () => {
    expect((await post(t.app, '/api/bling/conectar', {}, tecnico)).statusCode).toBe(403);
    expect((await post(t.app, '/api/bling/conectar', {}, gestor)).statusCode).toBe(403);
    expect((await post(t.app, '/api/bling/conectar', {})).statusCode).toBe(401);
  });

  it('o endereço de autorização leva o cliente e um state, e nunca o segredo', async () => {
    const r = await post(t.app, '/api/bling/conectar', {}, admin);
    const url = new URL(r.json<{ url: string }>().url);
    expect(url.origin + url.pathname).toBe('https://www.bling.com.br/Api/v3/oauth/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe(BLING_ID);
    expect(url.searchParams.get('state')?.length).toBeGreaterThan(20);
    expect(r.body).not.toContain(BLING_SEGREDO);
  });

  it('a volta troca o código por tokens (cliente no cabeçalho Basic), guarda cifrados e audita', async () => {
    await conectar();
    const troca = falso.chamadas.find((c) => c.url.endsWith('/oauth/token'));
    expect(troca?.metodo).toBe('POST');
    expect(troca?.cabecalhos['authorization']).toBe(
      `Basic ${Buffer.from(`${BLING_ID}:${BLING_SEGREDO}`).toString('base64')}`,
    );
    expect(troca?.cabecalhos['enable-jwt']).toBe('1');
    expect(new URLSearchParams(troca?.corpo).get('grant_type')).toBe('authorization_code');
    expect(troca?.corpo).not.toContain(BLING_SEGREDO);
    const r = await owner.pool.query<{ access_cifrado: string; refresh_cifrado: string }>(
      `select access_cifrado, refresh_cifrado from bling_conexao`,
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.access_cifrado.startsWith('v1.')).toBe(true);
    expect(JSON.stringify(r.rows)).not.toMatch(/acesso-1|renovacao-1/);
    expect(decifrar(r.rows[0]!.access_cifrado, CHAVE)).toBe('acesso-1');
    expect(decifrar(r.rows[0]!.refresh_cifrado, CHAVE)).toBe('renovacao-1');
    const estado = (await get(t.app, '/api/bling/estado', admin)).json();
    expect(estado).toMatchObject({ ativo: true, conectado: true, podeConectar: true });
    const aud = await owner.pool.query(
      `select usuario_id from auditoria where acao = 'bling_conectado'`,
    );
    expect(aud.rows).toEqual([{ usuario_id: adminId }]);
  });

  it('state inválido, de outra pessoa ou sem código: recusado, e nada é guardado', async () => {
    const r = await post(t.app, '/api/bling/conectar', {}, admin);
    const state = new URL(r.json<{ url: string }>().url).searchParams.get('state') ?? '';
    const outroAdmin = (await usuarioLogado(t.app, { perfis: ['admin'] })).cookies;
    for (const [consulta, cookies] of [
      [`code=${BLING_CODIGO_BOM}&state=lixo`, admin],
      [`code=${BLING_CODIGO_BOM}&state=${encodeURIComponent(state)}`, outroAdmin],
      [`state=${encodeURIComponent(state)}`, admin],
      [`code=${BLING_CODIGO_BOM}`, admin],
    ] as const) {
      const v = await get(t.app, `/api/bling/retorno?${consulta}`, cookies);
      expect(v.statusCode).toBe(302);
      expect(v.headers.location).toMatch(/erro=/);
    }
    expect(falso.chamadas.filter((c) => c.url.endsWith('/oauth/token'))).toHaveLength(0);
    const n = await owner.pool.query(`select count(*)::int as n from bling_conexao`);
    expect(n.rows[0].n).toBe(0);
  });

  it('um código que o Bling recusa volta com erro, sem guardar nada', async () => {
    const r = await post(t.app, '/api/bling/conectar', {}, admin);
    const state = new URL(r.json<{ url: string }>().url).searchParams.get('state') ?? '';
    const v = await get(
      t.app,
      `/api/bling/retorno?code=codigo-ruim&state=${encodeURIComponent(state)}`,
      admin,
    );
    expect(v.statusCode).toBe(302);
    expect(v.headers.location).toMatch(/erro=/);
    expect((await owner.pool.query(`select count(*)::int as n from bling_conexao`)).rows[0].n).toBe(
      0,
    );
  });

  it('um state assinado mas já vencido é recusado (o prazo é curto)', async () => {
    const corpo = Buffer.from(
      JSON.stringify({ u: adminId, e: Date.now() - 1000, n: 'x' }),
    ).toString('base64url');
    const mac = createHmac('sha256', Buffer.from(CHAVE, 'base64url'))
      .update(corpo)
      .digest('base64url');
    const v = await get(
      t.app,
      `/api/bling/retorno?code=${BLING_CODIGO_BOM}&state=${corpo}.${mac}`,
      admin,
    );
    expect(v.headers.location).toMatch(/erro=/);
    expect(falso.chamadas).toHaveLength(0);
  });
});

describe('consultar um cliente pelo CNPJ', () => {
  it('antes de conectar, responde que o Bling ainda não foi conectado (409)', async () => {
    const r = await consultar(a.id);
    expect(r.statusCode).toBe(409);
    expect(r.json<{ mensagem: string }>().mensagem).toMatch(/conectad/i);
  });

  it('devolve só os dados de cadastro, como proposta, e só faz GET', async () => {
    await conectar();
    const r = await consultar(a.id);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({
      encontrado: true,
      contato: {
        razaoSocial: 'AMOR SAÚDE DE CAMPO MOURÃO LTDA',
        nomeFantasia: 'AMOR SAÚDE',
        cnpj: CNPJ_NO_BLING,
        inscricaoEstadual: 'ISENTO',
        telefone: '(44) 3023-0236',
        email: 'financeiro@exemplo.test',
        endereco: 'Avenida Goioerê, 100 - Sala 2, Centro, Campo Mourão/PR, CEP 87301-000',
      },
    });
    const busca = falso.chamadas.find((c) => c.url.includes('numeroDocumento='));
    expect(busca?.url).toContain(`numeroDocumento=${CNPJ_NO_BLING}`);
    expect(busca?.cabecalhos['authorization']).toBe('Bearer acesso-1');
    expect(busca?.cabecalhos['enable-jwt']).toBe('1');
    expect(falso.escritas()).toEqual([]);
    const aud = await owner.pool.query(
      `select usuario_id, cliente_id, detalhes from auditoria where acao = 'bling_consultado'`,
    );
    expect(aud.rows).toHaveLength(1);
    expect(aud.rows[0]).toMatchObject({ cliente_id: a.id });
    expect(JSON.stringify(aud.rows)).not.toMatch(/AMOR|financeiro|ISENTO/);
  });

  it('um CNPJ que o Bling não conhece volta como "não encontrado"', async () => {
    await conectar();
    await owner.pool.query(`update clientes set cnpj = '11222333000181' where id = $1`, [a.id]);
    expect((await consultar(a.id)).json()).toEqual({ encontrado: false });
  });

  it('cliente sem CNPJ: pede para cadastrar o CNPJ (400)', async () => {
    await conectar();
    const r = await consultar(semCnpj.id);
    expect(r.statusCode).toBe(400);
    expect(r.json<{ mensagem: string }>().mensagem).toMatch(/CNPJ/);
  });

  it('o técnico não consulta (403) e quem não vê o cliente recebe 404', async () => {
    await conectar();
    expect((await consultar(a.id, tecnico)).statusCode).toBe(403);
    const so_b = (
      await usuarioLogado(t.app, {
        perfis: ['tecnico'],
        carteira: [semCnpj.id],
        individuais: [{ permissao: 'cadastrar_clientes', concedida: true }],
      })
    ).cookies;
    expect((await consultar(a.id, so_b)).statusCode).toBe(404);
  });

  it('token vencido: renova uma vez (a renovação gira) e guarda os tokens novos', async () => {
    await conectar();
    await owner.pool.query(`update bling_conexao set expira_em = now() - interval '1 minute'`);
    expect((await consultar(a.id)).statusCode).toBe(200);
    const renovacoes = falso.chamadas.filter((c) => c.corpo.includes('grant_type=refresh_token'));
    expect(renovacoes).toHaveLength(1);
    expect(new URLSearchParams(renovacoes[0]?.corpo).get('refresh_token')).toBe('renovacao-1');
    const r = await owner.pool.query<{ access_cifrado: string; refresh_cifrado: string }>(
      `select access_cifrado, refresh_cifrado from bling_conexao`,
    );
    expect(decifrar(r.rows[0]!.access_cifrado, CHAVE)).toBe('acesso-2');
    expect(decifrar(r.rows[0]!.refresh_cifrado, CHAVE)).toBe('renovacao-2');
    // A second look-up does not renew again.
    expect((await consultar(a.id)).statusCode).toBe(200);
    expect(falso.chamadas.filter((c) => c.corpo.includes('grant_type=refresh_token'))).toHaveLength(
      1,
    );
  });

  it('o Bling devolve 401 antes do prazo: renova e tenta de novo, uma vez', async () => {
    await conectar();
    falso.revogarAcesso();
    expect((await consultar(a.id)).statusCode).toBe(200);
    expect(falso.chamadas.filter((c) => c.corpo.includes('grant_type=refresh_token'))).toHaveLength(
      1,
    );
  });

  it('renovação recusada: pede para o administrador conectar de novo (409)', async () => {
    falso = criarBlingFalso({ recusarRenovacao: true });
    await conectar();
    await owner.pool.query(`update bling_conexao set expira_em = now() - interval '1 minute'`);
    const r = await consultar(a.id);
    expect(r.statusCode).toBe(409);
    expect(r.json<{ mensagem: string }>().mensagem).toMatch(/conectar de novo/i);
  });

  it('o Bling fora do ar vira uma mensagem clara (502), sem vazar detalhe', async () => {
    await conectar();
    const antes = falso.fetch;
    falso.fetch = (async () => {
      throw new Error('ECONNRESET segredo-interno');
    }) as typeof fetch;
    const r = await consultar(a.id);
    falso.fetch = antes;
    expect(r.statusCode).toBe(502);
    expect(r.body).not.toMatch(/ECONNRESET|segredo-interno/);
  });
});

describe('o limite de 3 pedidos por segundo do Bling', () => {
  it('o limitador espaça os pedidos (um só entra por vez, com o intervalo combinado)', async () => {
    const limitador = new LimitadorDoBling(60);
    const inicio = Date.now();
    const horas: number[] = [];
    await Promise.all(
      [0, 1, 2, 3].map(async () => {
        await limitador.esperar();
        horas.push(Date.now() - inicio);
      }),
    );
    horas.sort((x, y) => x - y);
    for (let i = 1; i < horas.length; i++) {
      expect((horas[i] ?? 0) - (horas[i - 1] ?? 0)).toBeGreaterThanOrEqual(50);
    }
  });
});
