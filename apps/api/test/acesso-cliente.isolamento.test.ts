// MANDATORY: customer users are denied by default on every route (docs/etapa-4.md).
// The test walks the registry of ALL registered routes, so a route added tomorrow is covered
// without anyone remembering to test it. Opening a route to customers means editing
// ROTAS_ABERTAS_AO_CLIENTE below, which is the review gate.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, get, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  limparBanco,
} from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

/** The only routes a customer user may reach: the portal, own attachments, own team, session. */
const ROTAS_ABERTAS_AO_CLIENTE = [
  'GET /api/auth/sessao',
  'POST /api/auth/logout',
  'GET /api/portal/inicio',
  'GET /api/portal/chamados',
  'GET /api/portal/chamados/:id',
  // Step 8: opening a ticket and the portal's own search (reviewed: portal-abrir*.test.ts).
  'POST /api/portal/chamados',
  'GET /api/portal/formulario-chamado',
  'GET /api/portal/busca',
  // Step 9: comment, confirm and "O problema continua" (reviewed: portal-acoes*.test.ts).
  'POST /api/portal/chamados/:id/comentarios',
  'POST /api/portal/chamados/:id/confirmar',
  'POST /api/portal/chamados/:id/reabrir',
  // Step 10: my machines, my company and contacts, WhatsApp consent (reviewed: portal-empresa*.test.ts).
  'GET /api/portal/maquinas',
  'GET /api/portal/maquinas/:id',
  'GET /api/portal/empresa',
  'GET /api/portal/whatsapp',
  'POST /api/portal/whatsapp/aceitar',
  'POST /api/portal/whatsapp/retirar',
  // Step 11: the portal bell and the e-mail preferences (reviewed: portal-avisos*.test.ts).
  'GET /api/portal/avisos',
  'POST /api/portal/avisos/lidas',
  'POST /api/portal/avisos/:id/lida',
  'GET /api/portal/preferencias-aviso',
  'PUT /api/portal/preferencias-aviso',
  // Step 13: the person's own LGPD requests and the customer manager's panel (reviewed:
  // lgpd-*.test.ts, acessos*.test.ts).
  'GET /api/portal/lgpd',
  'POST /api/portal/lgpd',
  'GET /api/portal/lgpd/:id/copia',
  'GET /api/portal/acessos',
  // Stage 6 (D5): the PUBLIC articles of the knowledge base, suggested while opening a ticket (reviewed: artigos*.test.ts).
  // The portal of a COMPUTER (docs/acesso-pelo-pc.md): the names to pick and the tickets of the machine; both answer "not found" to a person
  // and to anyone but the session of a computer (reviewed: pc-acesso*.test.ts).
  'GET /api/pc/eu',
  'GET /api/pc/chamados',
  'GET /api/portal/artigos',
  'GET /api/portal/artigos/:id',
  // Stage 6 (D7): where a scanned QR code leads, after the login; a machine the customer may not see answers like an unknown code (reviewed: qr*.test.ts).
  'GET /api/qr/:token',
  'GET /api/chamados/:id/anexos',
  'POST /api/chamados/:id/anexos',
  'POST /api/anexos/:id/link',
  'GET /api/anexos/baixar/:token',
  'GET /api/equipe-cliente',
  'POST /api/equipe-cliente/convites',
  'POST /api/equipe-cliente/usuarios/:id/desativar',
].sort();

const METODOS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const UUID = '66666666-6666-4666-8666-666666666666';

function nao_publicas(t: AppTeste) {
  return t.app.rotasRegistradas.filter(
    // The collection agent's routes are not for any user: they answer to a machine token and have
    // their own isolation file (agente.isolamento.test.ts).
    (r) => r.acesso.tipo !== 'publico' && r.acesso.tipo !== 'agente' && METODOS.includes(r.metodo),
  );
}

// What a customer gets for a route that does not exist at all.
const DESCONHECIDA = JSON.stringify({ mensagem: 'Não encontramos o que você procurou.' });

describe('deny by default for customers', () => {
  it('the routes open to customers are exactly the reviewed list', () => {
    const abertas = nao_publicas(t)
      .filter(
        (r) =>
          r.acesso.tipo !== 'publico' && r.acesso.tipo !== 'agente' && r.acesso.cliente === true,
      )
      .map((r) => `${r.metodo} ${r.url}`)
      .sort();
    expect(abertas).toEqual(ROTAS_ABERTAS_AO_CLIENTE);
  });

  it('every other non-public route answers a customer exactly like an unknown route (404), whatever the input', async () => {
    const c = await criarCliente('Hospital A');
    const cliente = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [c.id],
      unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
    });
    const rotas = nao_publicas(t).filter(
      (r) => !ROTAS_ABERTAS_AO_CLIENTE.includes(`${r.metodo} ${r.url}`),
    );
    expect(rotas.length).toBeGreaterThan(40); // the whole team API is being checked
    const falhas: string[] = [];
    for (const r of rotas) {
      const url = r.url.replace(/:\w+/g, UUID);
      const resposta = await t.app.inject({
        method: r.metodo as 'GET',
        url,
        // Invalid or empty input on purpose: authorization comes before validation.
        payload: r.metodo === 'GET' ? undefined : {},
        cookies: cliente.cookies,
        headers: { origin: 'http://localhost:5173' },
      });
      if (resposta.statusCode !== 404 || resposta.body !== DESCONHECIDA)
        falhas.push(`${r.metodo} ${r.url} -> ${resposta.statusCode}`);
    }
    expect(falhas).toEqual([]);
  });

  it('the customer manager gets the same 404 on every team route', async () => {
    const c = await criarCliente('Hospital A');
    const gestor = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [c.id],
      unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
      gestorCliente: true,
    });
    const falhas: string[] = [];
    for (const r of nao_publicas(t).filter(
      (r) => !ROTAS_ABERTAS_AO_CLIENTE.includes(`${r.metodo} ${r.url}`),
    )) {
      const resposta = await t.app.inject({
        method: r.metodo as 'GET',
        url: r.url.replace(/:\w+/g, UUID),
        payload: r.metodo === 'GET' ? undefined : {},
        cookies: gestor.cookies,
        headers: { origin: 'http://localhost:5173' },
      });
      if (resposta.statusCode !== 404 || resposta.body !== DESCONHECIDA)
        falhas.push(`${r.metodo} ${r.url} -> ${resposta.statusCode}`);
    }
    expect(falhas).toEqual([]);
  });

  it('the answer for a team route is byte-for-byte the answer for a route that does not exist', async () => {
    const c = await criarCliente('Hospital A');
    const cliente = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [c.id],
      unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
    });
    const desconhecida = await get(t.app, '/api/rota-que-nao-existe', cliente.cookies);
    const daEquipe = await get(t.app, '/api/usuarios', cliente.cookies);
    expect(desconhecida.statusCode).toBe(404);
    expect(daEquipe.statusCode).toBe(404);
    expect(daEquipe.body).toBe(desconhecida.body);
    expect(daEquipe.body).toBe(DESCONHECIDA);
    // Nothing about profiles or rules in the message.
    expect(daEquipe.body).not.toMatch(/perfil|permiss|acesso|cliente|equipe/i);
  });

  it('the exposure that was found: machines and search no longer answer a customer', async () => {
    const c = await criarCliente('Hospital A');
    await criarMaquina(c, {
      ipInterno: '192.168.0.50',
      serial: 'SN-ABC-123',
      patrimonio: 'PAT-77',
    });
    const cliente = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [c.id],
      unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
    });
    for (const url of [
      '/api/maquinas',
      `/api/maquinas/${UUID}`,
      '/api/busca?q=PAT',
      '/api/busca?q=192.168',
      '/api/notificacoes',
      '/api/expediente',
      '/api/clientes',
    ]) {
      const r = await get(t.app, url, cliente.cookies);
      expect(r.statusCode, url).toBe(404);
      expect(r.body, url).toBe(DESCONHECIDA);
      expect(r.body, url).not.toMatch(/192\.168|SN-ABC|PAT-77/);
    }
  });

  it('an unauthenticated request is still 401 (not 404) on team routes', async () => {
    expect((await get(t.app, '/api/maquinas')).statusCode).toBe(401);
    expect((await get(t.app, '/api/busca?q=x')).statusCode).toBe(401);
  });
});

describe('the team keeps its access, unchanged', () => {
  it('a technician still reaches machines, search, notifications, the queue and ticket detail', async () => {
    const c = await criarCliente('Hospital A');
    const m = await criarMaquina(c, { nome: 'RECEPCAO-01' });
    const ch = await criarChamado(c, { maquinaId: m.id });
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] });
    for (const url of [
      '/api/maquinas',
      `/api/maquinas/${m.id}`,
      '/api/busca?q=RECEPCAO',
      '/api/notificacoes',
      '/api/expediente',
      '/api/chamados',
      `/api/chamados/${ch.id}`,
      '/api/auth/sessao',
    ]) {
      expect((await get(t.app, url, tec.cookies)).statusCode, url).toBe(200);
    }
    const achado = (await get(t.app, '/api/busca?q=RECEPCAO', tec.cookies)).json();
    expect(achado.maquinas.map((x: { id: string }) => x.id)).toEqual([m.id]);
  });

  it('the admin and the store manager still reach their own areas', async () => {
    const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
    const gestor = await usuarioLogado(t.app, { perfis: ['gestor'] });
    expect((await get(t.app, '/api/usuarios', admin.cookies)).statusCode).toBe(200);
    expect((await get(t.app, '/api/clientes', gestor.cookies)).statusCode).toBe(200);
    expect((await get(t.app, '/api/convites', admin.cookies)).statusCode).toBe(200);
  });

  it('team users still cannot reach what is not theirs (permission check unchanged)', async () => {
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'] });
    expect((await get(t.app, '/api/usuarios', tec.cookies)).statusCode).toBe(403);
  });
});
