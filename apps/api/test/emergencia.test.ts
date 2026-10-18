// Step 12 (docs/etapa-4.md, criterion 22): the public emergency page works without login and shows
// no customer data. Phone, WhatsApp, opening hours and the next closed holidays only; the
// WhatsApp link holds the number and nothing else; 30 requests per minute per IP; and no other
// /api answer may be kept by any cache.
import { linkWhatsappLoja, type EmergenciaPublica } from '@glpi/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { carregarConfig } from '../src/config.js';
import { sincronizarExpediente } from '../src/db/referencias.js';
import { feriados, horariosExpediente } from '../src/db/schema.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

const URL = '/api/publico/emergencia';
let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({
    config: { CONTATO_TELEFONE: '(11) 4000-1234', CONTATO_WHATSAPP: '5511999998888' },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);
// The hours and holidays are reference data that no other test file expects to change: put the
// defaults back after every test (the sync only fills what is missing, so empty the tables first).
afterEach(async () => {
  await owner.db.delete(horariosExpediente);
  await owner.db.delete(feriados);
  await sincronizarExpediente(owner.db);
});

const lerPagina = async () => (await get(t.app, URL)).json() as EmergenciaPublica;
const diaIso = (deslocamento: number) =>
  new Date(Date.now() + deslocamento * 86_400_000).toISOString().slice(0, 10);

describe('without login', () => {
  it('answers 200 to anyone, with the phone, the WhatsApp number, the hours and the next closed days', async () => {
    const r = await get(t.app, URL);
    expect(r.statusCode).toBe(200);
    const p = r.json() as EmergenciaPublica;
    expect(p.telefone).toBe('(11) 4000-1234');
    expect(p.whatsapp).toBe('5511999998888');
    expect(Array.isArray(p.horarios)).toBe(true);
    expect(Array.isArray(p.feriados)).toBe(true);
    expect(Math.abs(Date.parse(p.geradoEm) - Date.now())).toBeLessThan(60_000);
  });

  it('the hours are the ones the store configured (stage 3), by weekday', async () => {
    await owner.db.delete(horariosExpediente);
    await owner.db.insert(horariosExpediente).values([
      { diaSemana: 1, inicio: '08:00', fim: '18:00', pausaInicio: '12:00', pausaFim: '13:00' },
      { diaSemana: 6, inicio: '09:00', fim: '12:00' },
    ]);
    const p = await lerPagina();
    expect(p.horarios).toEqual([
      { diaSemana: 1, inicio: '08:00', fim: '18:00', pausaInicio: '12:00', pausaFim: '13:00' },
      { diaSemana: 6, inicio: '09:00', fim: '12:00', pausaInicio: null, pausaFim: null },
    ]);
  });

  it('the holidays are only the NEXT CLOSED days, in order, at most five', async () => {
    await owner.db.delete(feriados);
    await owner.db.insert(feriados).values([
      { data: diaIso(-3), descricao: 'Já passou', tipo: 'fechado' },
      { data: diaIso(40), descricao: 'Quarto', tipo: 'fechado' },
      { data: diaIso(10), descricao: 'Primeiro', tipo: 'fechado' },
      {
        data: diaIso(15),
        descricao: 'Meio expediente',
        tipo: 'horario_reduzido',
        horarioInicio: '08:00',
        horarioFim: '12:00',
      },
      { data: diaIso(20), descricao: 'Segundo', tipo: 'fechado' },
      { data: diaIso(30), descricao: 'Terceiro', tipo: 'fechado' },
      { data: diaIso(50), descricao: 'Quinto', tipo: 'fechado' },
      { data: diaIso(60), descricao: 'Sexto', tipo: 'fechado' },
    ]);
    const p = await lerPagina();
    expect(p.feriados.map((f) => f.descricao)).toEqual([
      'Primeiro',
      'Segundo',
      'Terceiro',
      'Quarto',
      'Quinto',
    ]);
    expect(p.feriados[0]?.data).toBe(diaIso(10));
  });

  it('is the same for a logged-in customer (it never depends on who asks)', async () => {
    const a = await criarCliente('Hospital A');
    const dono = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const anonimo = (await get(t.app, URL)).json();
    const logado = (await get(t.app, URL, dono.cookies)).json();
    expect({ ...logado, geradoEm: '' }).toEqual({ ...anonimo, geradoEm: '' });
  });
});

describe('the service worker keeps this answer offline, so it must be the same for everyone', () => {
  const semHora = (corpo: string) => corpo.replace(/"geradoEm":"[^"]+"/, '"geradoEm":""');

  it('is identical for anonymous, customer, team and a request with a made-up cookie, and never sets a cookie', async () => {
    const a = await criarCliente('Hospital A');
    const cliente = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const equipe = await usuarioLogado(t.app, { perfis: ['tecnico'] });
    const quem: [string, Record<string, string> | undefined][] = [
      ['anonymous', undefined],
      ['customer', cliente.cookies],
      ['team', equipe.cookies],
      ['made-up session', { glpi_sessao: 'lixo-qualquer' }],
      ['made-up device', { glpi_dispositivo: 'lixo-qualquer' }],
    ];
    const respostas = [];
    for (const [nome, cookies] of quem) {
      const r = await get(t.app, URL, cookies);
      expect(r.statusCode, nome).toBe(200);
      expect(r.headers['set-cookie'], nome).toBeUndefined();
      expect(r.headers['vary'] ?? '', nome).not.toBe('*');
      expect(r.headers['cache-control'], nome).toBe('public, max-age=60');
      respostas.push(semHora(r.body));
    }
    expect(new Set(respostas).size).toBe(1);
    // And it names no person: only the closed list of keys, whoever asks.
    expect(Object.keys(JSON.parse(respostas[0]!)).sort()).toEqual([
      'feriados',
      'geradoEm',
      'horarios',
      'telefone',
      'whatsapp',
    ]);
  });

  it('answers the exact same way every time (nothing in it depends on the request)', async () => {
    const corpos = new Set<string>();
    for (let i = 0; i < 5; i++) corpos.add(semHora((await get(t.app, URL, { x: String(i) })).body));
    expect(corpos.size).toBe(1);
  });
});

describe('no customer, ticket, machine or user data', () => {
  it('shows only the allowed keys, and none of the fictitious data in the database', async () => {
    const a = await criarCliente('Hospital Sigiloso A');
    const dono = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    await criarMaquina(a, {
      nome: 'MAQUINA-SECRETA-77',
      anydeskId: '987654321',
      ipInterno: '10.77.77.77',
      serial: 'SERIAL-SECRETO-ZZ',
    });
    await criarChamado(a, {
      solicitanteId: dono.usuario.id,
      titulo: 'TITULO-SECRETO-EMERGENCIA',
      descricao: 'DESCRICAO-SECRETA-EMERGENCIA',
    });
    const r = await get(t.app, URL);
    expect(Object.keys(r.json()).sort()).toEqual([
      'feriados',
      'geradoEm',
      'horarios',
      'telefone',
      'whatsapp',
    ]);
    for (const proibido of [
      'Hospital Sigiloso',
      'MAQUINA-SECRETA',
      '987654321',
      '10.77.77.77',
      'SERIAL-SECRETO',
      'TITULO-SECRETO',
      'DESCRICAO-SECRETA',
      dono.usuario.email,
    ]) {
      expect(r.body, proibido).not.toContain(proibido);
    }
  });

  it('the database readers return only hours and closed holidays (no customer table is opened)', async () => {
    const { comoApp } = await import('./helpers/db.js');
    const { sql } = await import('drizzle-orm');
    const colunas = async (consulta: string) => {
      const r = await comoApp(null, (tx) => tx.execute(sql.raw(consulta)));
      return Object.keys(r.rows[0] ?? {}).sort();
    };
    expect(await colunas('select * from publico_horarios_atendimento()')).toEqual([
      'dia_semana',
      'fim',
      'inicio',
      'pausa_fim',
      'pausa_inicio',
    ]);
    await owner.db
      .insert(feriados)
      .values({ data: diaIso(5), descricao: 'Teste', tipo: 'fechado' });
    expect(await colunas('select * from publico_feriados_fechados()')).toEqual([
      'data',
      'descricao',
    ]);
    // And a request with no user still cannot read the team's tables directly.
    const direto = await comoApp(null, (tx) => tx.execute(sql`select * from horarios_expediente`));
    expect(direto.rows).toEqual([]);
  });
});

describe('the WhatsApp link holds only the number', () => {
  it('is https://wa.me/<number>, with no text and no parameters', () => {
    expect(linkWhatsappLoja('5511999998888')).toBe('https://wa.me/5511999998888');
    for (const numero of ['5511999998888', '551140001234']) {
      const link = linkWhatsappLoja(numero);
      expect(link).toMatch(/^https:\/\/wa\.me\/\d{10,15}$/);
      expect(link).not.toMatch(/[?&=#%]|text/i);
    }
  });

  it('the settings accept only digits for WhatsApp and a phone-looking text, or nothing', () => {
    const base = { ...process.env, NODE_ENV: 'test', DATABASE_URL: process.env.TEST_DATABASE_URL };
    for (const ruim of [
      '55 11 99999-8888',
      '+5511999998888',
      'abc',
      '123',
      '5511999998888?text=oi',
    ]) {
      expect(() => carregarConfig({ ...base, CONTATO_WHATSAPP: ruim }), ruim).toThrow();
    }
    expect(() => carregarConfig({ ...base, CONTATO_TELEFONE: '<script>' })).toThrow();
    expect(
      carregarConfig({ ...base, CONTATO_WHATSAPP: '', CONTATO_TELEFONE: '' }).CONTATO_WHATSAPP,
    ).toBeUndefined();
    expect(carregarConfig({ ...base, CONTATO_WHATSAPP: '5511999998888' }).CONTATO_WHATSAPP).toBe(
      '5511999998888',
    );
  });

  it('the page answers null (not an invented number) when the store has not set them yet', async () => {
    const semNumeros = await criarAppTeste({
      config: { CONTATO_TELEFONE: undefined, CONTATO_WHATSAPP: undefined },
    });
    const p = (await get(semNumeros.app, URL)).json() as EmergenciaPublica;
    expect(p.telefone).toBeNull();
    expect(p.whatsapp).toBeNull();
    await semNumeros.app.close();
  });
});

describe('the limit of public routes: 30 per minute per IP', () => {
  it('the 31st request in a minute gets the usual "muitas solicitações" answer', async () => {
    const limitado = await criarAppTeste({ config: { LIMITE_PUBLICO_POR_MIN: 30 } });
    const respostas: number[] = [];
    for (let i = 0; i < 31; i++) respostas.push((await get(limitado.app, URL)).statusCode);
    expect(respostas.slice(0, 30)).toEqual(Array(30).fill(200));
    expect(respostas[30]).toBe(429);
    const bloqueada = await get(limitado.app, URL);
    expect(bloqueada.json().mensagem ?? bloqueada.body).toContain('Muitas solicitações');
    await limitado.app.close();
  });
});

describe('caches: only the emergency data may be kept, everything else under /api is no-store', () => {
  it('the emergency answer is public and short-lived', async () => {
    expect((await get(t.app, URL)).headers['cache-control']).toBe('public, max-age=60');
  });

  it('login, session, portal and error answers all say no-store', async () => {
    const a = await criarCliente('Hospital A');
    const dono = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    await criarChamado(a, { solicitanteId: dono.usuario.id });
    const urls: [string, Record<string, string> | undefined][] = [
      ['/api/saude', undefined],
      ['/api/auth/sessao', undefined], // 401
      ['/api/auth/sessao', dono.cookies],
      ['/api/portal/inicio', dono.cookies],
      ['/api/portal/chamados', dono.cookies],
      ['/api/portal/chamados/88888888-8888-4888-8888-888888888888', dono.cookies], // 404
      ['/api/portal/empresa', dono.cookies],
      ['/api/portal/avisos', dono.cookies],
      ['/api/nao-existe', dono.cookies], // unknown route
    ];
    for (const [url, cookies] of urls) {
      const r = await get(t.app, url, cookies);
      expect(r.headers['cache-control'], `${url} (${r.statusCode})`).toBe('no-store');
    }
  });

  it('the attachment download keeps its own private no-store rule', async () => {
    // Set by the route itself (unchanged): the hook never overrides a header the route chose.
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const fonte = readFileSync(join(__dirname, '..', 'src', 'anexos', 'rotas.ts'), 'utf8');
    expect(fonte).toContain("'no-store, private'");
  });
});
