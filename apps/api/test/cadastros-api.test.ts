import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, eventosMaquina, maquinas, usuarioClienteUnidades } from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type Cookies } from './helpers/app.js';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  criarSetor,
  criarUsuario,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

let app: FastifyInstance;
let logs: string[];

beforeAll(async () => {
  ({ app, logs } = await criarAppTeste());
});
afterAll(async () => {
  await app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

function enviar(metodo: 'PATCH' | 'PUT', url: string, payload: object, cookies: Cookies) {
  return app.inject({
    method: metodo,
    url,
    payload,
    cookies,
    headers: { origin: 'http://localhost:5173' },
  });
}

const CNPJ_VALIDO = '11.222.333/0001-81';

describe('customers', () => {
  it('rejects a CNPJ with an invalid check digit (criterion 11)', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    const r = await post(
      app,
      '/api/clientes',
      { codigoCliente: 'HOSP1', razaoSocial: 'Hospital', cnpj: '11.222.333/0001-82' },
      cookies,
    );
    expect(r.statusCode).toBe(400);
    expect(r.json().campos.cnpj).toBe('CNPJ inválido. Confira os números.');
    const ok = await post(
      app,
      '/api/clientes',
      { codigoCliente: 'hosp1', razaoSocial: 'Hospital', cnpj: CNPJ_VALIDO },
      cookies,
    );
    expect(ok.statusCode).toBe(201);
    const ficha = await get(app, `/api/clientes/${ok.json().id}`, cookies);
    expect(ficha.json()).toMatchObject({ codigoCliente: 'HOSP1', cnpj: '11222333000181' });
  });

  it('customer code and CNPJ are unique, with clear messages', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    await post(
      app,
      '/api/clientes',
      { codigoCliente: 'A1', razaoSocial: 'A', cnpj: CNPJ_VALIDO },
      cookies,
    );
    const codigo = await post(
      app,
      '/api/clientes',
      { codigoCliente: 'A1', razaoSocial: 'B' },
      cookies,
    );
    expect(codigo.statusCode).toBe(409);
    expect(codigo.json().campos.codigoCliente).toMatch(/código/);
    const cnpj = await post(
      app,
      '/api/clientes',
      { codigoCliente: 'A2', razaoSocial: 'B', cnpj: CNPJ_VALIDO },
      cookies,
    );
    expect(cnpj.statusCode).toBe(409);
  });

  it('a technician cannot register customers', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico_amplo'] });
    const r = await post(app, '/api/clientes', { codigoCliente: 'X', razaoSocial: 'X' }, cookies);
    expect(r.statusCode).toBe(403);
  });

  it('a deactivated customer leaves the default list and search, and can be reactivated', async () => {
    const c = await criarCliente('Clínica Desativada');
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    await post(app, `/api/clientes/${c.id}/desativar`, {}, cookies);
    expect((await get(app, '/api/clientes', cookies)).json()).toEqual([]);
    expect((await get(app, '/api/clientes?inativos=1', cookies)).json()).toHaveLength(1);
    expect((await get(app, '/api/busca?q=Desativada', cookies)).json().clientes).toEqual([]);
    await post(app, `/api/clientes/${c.id}/reativar`, {}, cookies);
    expect((await get(app, '/api/clientes', cookies)).json()).toHaveLength(1);
  });

  it('edits are audited with changed fields only; internal notes without values (criterion 7)', async () => {
    const c = await criarCliente('Escritório');
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    await enviar(
      'PATCH',
      `/api/clientes/${c.id}`,
      { nomeFantasia: 'Escritório Central', observacoesInternas: 'senha do wifi: segredo123' },
      cookies,
    );
    const [r] = await owner.db
      .select()
      .from(auditoria)
      .where(eq(auditoria.acao, 'cliente_alterado'));
    expect(r?.detalhes).toEqual({
      alteracoes: [
        { campo: 'nome_fantasia', antes: null, depois: 'Escritório Central' },
        { campo: 'observacoes_internas', alterado: true },
      ],
    });
    expect(JSON.stringify(await owner.db.select().from(auditoria))).not.toContain('segredo123');
  });
});

describe('units and sectors', () => {
  it('a unit with active machines cannot be deactivated; the API lists them (criterion 5)', async () => {
    const c = await criarCliente();
    const m = await criarMaquina(c, { nome: 'PC-RECEPCAO' });
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    const r = await post(app, `/api/unidades/${c.unidadeId}/desativar`, {}, cookies);
    expect(r.statusCode).toBe(409);
    expect(r.json().maquinas).toEqual([{ id: m.id, nome: 'PC-RECEPCAO' }]);
    await post(app, `/api/maquinas/${m.id}/desativar`, {}, cookies);
    expect(
      (await post(app, `/api/unidades/${c.unidadeId}/desativar`, {}, cookies)).statusCode,
    ).toBe(204);
  });

  it('creates units, sectors and contracts', async () => {
    const c = await criarCliente();
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    const un = await post(app, `/api/clientes/${c.id}/unidades`, { nome: 'Filial Norte' }, cookies);
    const se = await post(
      app,
      `/api/unidades/${un.json().id}/setores`,
      { nome: 'Financeiro' },
      cookies,
    );
    const ct = await post(
      app,
      `/api/clientes/${c.id}/contratos`,
      { tipo: 'por_horas', horasIncluidas: 10, inicio: '2026-01-01', fim: '2026-12-31' },
      cookies,
    );
    expect([un.statusCode, se.statusCode, ct.statusCode]).toEqual([201, 201, 201]);
    const fim = await post(
      app,
      `/api/clientes/${c.id}/contratos`,
      { tipo: 'mensal', inicio: '2026-06-01', fim: '2026-01-01' },
      cookies,
    );
    expect(fim.json().campos.fim).toBe('O fim não pode ser antes do início.');
    const ficha = (await get(app, `/api/clientes/${c.id}`, cookies)).json();
    expect(
      ficha.unidades.find((u: { nome: string }) => u.nome === 'Filial Norte').setores[0].nome,
    ).toBe('Financeiro');
    expect(ficha.contratos[0]).toMatchObject({ tipo: 'por_horas', horasIncluidas: '10.00' });
  });
});

describe('machines', () => {
  it('rejects repeated patrimonio or serial in the same customer, accepts in another (criterion 3)', async () => {
    const a = await criarCliente();
    const b = await criarCliente();
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    const nova = (c: typeof a) => ({
      clienteId: c.id,
      unidadeId: c.unidadeId,
      nome: 'PC',
      patrimonio: 'PAT-1',
      serial: 'SN-1',
    });
    expect((await post(app, '/api/maquinas', nova(a), cookies)).statusCode).toBe(201);
    const dup = await post(app, '/api/maquinas', nova(a), cookies);
    expect(dup.statusCode).toBe(409);
    expect(dup.json().mensagem).toMatch(/patrimônio|serial/);
    expect((await post(app, '/api/maquinas', nova(b), cookies)).statusCode).toBe(201);
  });

  it('rejects a unit of another customer (criterion 2, API)', async () => {
    const a = await criarCliente();
    const b = await criarCliente();
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    const r = await post(
      app,
      '/api/maquinas',
      { clienteId: a.id, unidadeId: b.unidadeId, nome: 'PC' },
      cookies,
    );
    expect(r.statusCode).toBe(400);
    expect(r.json().mensagem).toBe('A unidade escolhida não pertence a este cliente.');
  });

  it('a technician changing patrimonio through the API directly gets 403', async () => {
    const c = await criarCliente();
    const m = await criarMaquina(c, { patrimonio: 'PAT-1' });
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico'], carteira: [c.id] });
    const r = await enviar('PATCH', `/api/maquinas/${m.id}`, { patrimonio: 'PAT-2' }, cookies);
    expect(r.statusCode).toBe(403);
    expect(r.json().mensagem).toBe('Você só pode alterar os dados operacionais da máquina.');
    const [salvo] = await owner.db.select().from(maquinas).where(eq(maquinas.id, m.id));
    expect(salvo?.patrimonio).toBe('PAT-1');
  });

  it('a technician edits operational fields and creates tags on the fly', async () => {
    const c = await criarCliente();
    const setor = await criarSetor(c);
    const m = await criarMaquina(c);
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico'], carteira: [c.id] });
    const r = await enviar(
      'PATCH',
      `/api/maquinas/${m.id}`,
      {
        usuarioAtual: 'joana',
        setorId: setor.id,
        sistemaOperacional: 'Windows 11 Pro',
        ipInterno: '192.168.0.20',
        anydeskId: '123 456 789',
        tags: ['Impressora', 'impressora', 'Financeiro'],
      },
      cookies,
    );
    expect(r.statusCode).toBe(204);
    const ficha = (await get(app, `/api/maquinas/${m.id}`, cookies)).json();
    expect(ficha).toMatchObject({
      usuarioAtual: 'joana',
      temAnydesk: true,
      setor: { id: setor.id },
      tags: ['Financeiro', 'Impressora'],
      statusAgente: 'sem_agente',
    });
    // Stage 3: the record never carries the AnyDesk ID; it is revealed on demand.
    expect(ficha.anydeskId).toBeUndefined();
    const revelado = await post(app, `/api/maquinas/${m.id}/anydesk`, {}, cookies);
    expect(revelado.json()).toEqual({ anydeskId: '123456789' });
  });

  it('user change creates a machine event with old and new values (criterion 6, API)', async () => {
    const c = await criarCliente();
    const m = await criarMaquina(c, { usuarioAtual: 'carlos' });
    const { cookies, usuario } = await usuarioLogado(app, {
      perfis: ['tecnico'],
      carteira: [c.id],
    });
    await enviar('PATCH', `/api/maquinas/${m.id}`, { usuarioAtual: 'beatriz' }, cookies);
    const hist = (await get(app, `/api/maquinas/${m.id}/historico`, cookies)).json();
    const troca = hist.find((e: { tipo: string }) => e.tipo === 'troca_usuario');
    expect(troca).toMatchObject({
      dadosAnteriores: { usuario_atual: 'carlos' },
      dadosNovos: { usuario_atual: 'beatriz' },
      autor: 'Usuário Teste',
    });
    const [ev] = await owner.db
      .select()
      .from(eventosMaquina)
      .where(eq(eventosMaquina.tipo, 'troca_usuario'));
    expect(ev?.autorId).toBe(usuario.id);
  });

  it('audit never carries AnyDesk values; machine events do, and logs do not (criterion 7)', async () => {
    logs.length = 0;
    const c = await criarCliente();
    const m = await criarMaquina(c, { anydeskId: '555444333' });
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    await enviar(
      'PATCH',
      `/api/maquinas/${m.id}`,
      { anydeskId: '777666555', nome: 'PC-NOVO' },
      cookies,
    );
    const [r] = await owner.db
      .select()
      .from(auditoria)
      .where(eq(auditoria.acao, 'maquina_alterada'));
    expect(r?.detalhes).toEqual({
      alteracoes: [
        { campo: 'nome', antes: m.nome, depois: 'PC-NOVO' },
        { campo: 'anydesk_id', alterado: true },
      ],
    });
    const todaAuditoria = JSON.stringify(await owner.db.select().from(auditoria));
    expect(todaAuditoria).not.toContain('555444333');
    expect(todaAuditoria).not.toContain('777666555');
    expect(logs.join('\n')).not.toContain('777666555');
    const [ev] = await owner.db
      .select()
      .from(eventosMaquina)
      .where(eq(eventosMaquina.tipo, 'troca_anydesk'));
    expect(ev?.dadosNovos).toEqual({ anydesk_id: '777666555' });
  });

  it('validates IP and AnyDesk formats', async () => {
    const c = await criarCliente();
    const m = await criarMaquina(c);
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    const r = await enviar(
      'PATCH',
      `/api/maquinas/${m.id}`,
      { ipInterno: '999.1.1.1', anydeskId: '12' },
      cookies,
    );
    expect(r.statusCode).toBe(400);
    expect(Object.keys(r.json().campos).sort()).toEqual(['anydeskId', 'ipInterno']);
  });
});

describe('portfolio and customer-user units', () => {
  it('managers assign customers to technicians; audited with customer codes', async () => {
    const a = await criarCliente();
    const b = await criarCliente();
    const t = await criarUsuario({ perfis: ['tecnico'] });
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    const lista = (await get(app, '/api/carteira', cookies)).json();
    expect(lista.tecnicos.map((x: { id: string }) => x.id)).toContain(t.id);
    expect(
      (await enviar('PUT', `/api/carteira/${t.id}`, { clienteIds: [a.id, b.id] }, cookies))
        .statusCode,
    ).toBe(204);
    const [r] = await owner.db
      .select()
      .from(auditoria)
      .where(eq(auditoria.acao, 'carteira_alterada'));
    expect(r?.detalhes).toEqual({
      alteracoes: [
        { campo: 'clientes', antes: [], depois: [a.codigoCliente, b.codigoCliente].sort() },
      ],
    });
  });

  it('a technician cannot manage portfolios', async () => {
    const t = await criarUsuario({ perfis: ['tecnico'] });
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico_amplo'] });
    expect(
      (await enviar('PUT', `/api/carteira/${t.id}`, { clienteIds: [] }, cookies)).statusCode,
    ).toBe(403);
  });

  it('the team links units to a customer user, which then controls the visible machines', async () => {
    const c = await criarCliente();
    const m = await criarMaquina(c);
    const { usuario: cli, cookies: cookiesCliente } = await usuarioLogado(app, {
      perfis: ['cliente'],
      clientes: [c.id],
    });
    // The customer machine API is closed (404); what a customer sees is decided by RLS.
    const vistas = () => comoApp(cli.id, (tx) => tx.select({ id: maquinas.id }).from(maquinas));
    expect(await vistas()).toEqual([]);
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    const r = await enviar(
      'PUT',
      `/api/usuarios-cliente/${cli.id}/unidades`,
      { clienteId: c.id, unidadeIds: [c.unidadeId] },
      cookies,
    );
    expect(r.statusCode).toBe(204);
    expect((await vistas()).map((x) => x.id)).toEqual([m.id]);
    const vinculos = await owner.db.select().from(usuarioClienteUnidades);
    expect(vinculos).toHaveLength(1);
    // A customer user can never link units to themselves.
    expect(
      (
        await enviar(
          'PUT',
          `/api/usuarios-cliente/${cli.id}/unidades`,
          { clienteId: c.id, unidadeIds: [] },
          cookiesCliente,
        )
      ).statusCode,
    ).toBe(404);
  });

  it('rejects units of another customer', async () => {
    const a = await criarCliente();
    const b = await criarCliente();
    const cli = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    const { cookies } = await usuarioLogado(app, { perfis: ['gestor'] });
    const r = await enviar(
      'PUT',
      `/api/usuarios-cliente/${cli.id}/unidades`,
      { clienteId: a.id, unidadeIds: [b.unidadeId] },
      cookies,
    );
    expect(r.statusCode).toBe(400);
  });
});

describe('search performance (criterion 9)', () => {
  it('answers in under one second with 5,000 machines', async () => {
    const c = await criarCliente('Rede Grande');
    await owner.db.execute(sql`
      insert into maquinas (cliente_id, unidade_id, nome, usuario_atual, serial, patrimonio, ip_interno, anydesk_id)
      select ${c.id}, ${c.unidadeId}, 'PC-' || lpad(i::text, 5, '0'), 'usuario' || i, 'SN' || i, 'PAT' || i,
             '10.0.' || (i / 250) || '.' || (i % 250), (100000000 + i)::text
      from generate_series(1, 5000) i
    `);
    await owner.db.execute(sql`analyze maquinas`);
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico'], carteira: [c.id] });
    for (const q of ['PC-04', 'usuario42', '10.0.3.1', 'SN49', '100004', 'Rede']) {
      const inicio = performance.now();
      const r = await get(app, `/api/busca?q=${encodeURIComponent(q)}`, cookies);
      const ms = performance.now() - inicio;
      expect(r.statusCode).toBe(200);
      expect(r.json().maquinas.length, q).toBeGreaterThan(0);
      expect(r.json().maquinas.length).toBeLessThanOrEqual(10);
      expect(ms, `${q}: ${ms.toFixed(0)} ms`).toBeLessThan(1000);
    }
  });
});
