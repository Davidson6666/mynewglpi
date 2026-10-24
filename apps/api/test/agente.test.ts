// Stage 5, step 1 (docs/etapa-5.md, D3 and D4): the server side of the collection agent, driven by
// a fake agent. Enrollment with a one-time code, the token kept only as a hash, the heartbeat, the
// strict inventory, the origin of collected values, clones and revocation.
import { estadoDoAgente } from '@glpi/shared';
import { createHash } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, eventosMaquina, maquinas } from '../src/db/schema.js';
import { criarAppTeste, post, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import {
  AgenteFalso,
  IMPRESSAO_B,
  gerarCodigo,
  inventarioExemplo,
} from './helpers/agente-falso.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  // The per-address request limits have their own test below; here they must not get in the way.
  t = await criarAppTeste({
    config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

let cliente: Awaited<ReturnType<typeof criarCliente>>;
let maquina: Awaited<ReturnType<typeof criarMaquina>>;
let tecnico: Cookies;
beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquina = await criarMaquina(cliente, { nome: 'PC-FINANCEIRO' });
  ({ cookies: tecnico } = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [cliente.id],
  }));
});

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const eventos = (tipo: string) =>
  owner.db
    .select()
    .from(eventosMaquina)
    .where(sql`${eventosMaquina.maquinaId} = ${maquina.id} and ${eventosMaquina.tipo} = ${tipo}`);
const acoesDeAuditoria = async () =>
  (await owner.db.select({ acao: auditoria.acao }).from(auditoria)).map((a) => a.acao);
const maquinaAtual = async () =>
  (await owner.db.select().from(maquinas).where(eq(maquinas.id, maquina.id)))[0]!;

async function agenteRegistrado(impressao?: string) {
  const agente = new AgenteFalso(t.app, impressao);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquina.id));
  return agente;
}

describe('installation code', () => {
  it('is generated on the machine record, shown once, valid for 24 hours, and only its hash is kept', async () => {
    const r = await post(t.app, `/api/maquinas/${maquina.id}/agente/codigo`, {}, tecnico);
    expect(r.statusCode).toBe(201);
    const { codigo, expiraEm } = r.json<{ codigo: string; expiraEm: string }>();
    expect(codigo).toMatch(/^[A-HJ-KM-NP-Z2-9]{4}(-[A-HJ-KM-NP-Z2-9]{4}){3}$/);
    const horas = (Date.parse(expiraEm) - Date.now()) / 3_600_000;
    expect(horas).toBeGreaterThan(23.9);
    expect(horas).toBeLessThanOrEqual(24);

    const linhas = (await owner.pool.query('select * from codigos_registro')).rows;
    expect(linhas).toHaveLength(1);
    expect(JSON.stringify(linhas)).not.toContain(codigo.replaceAll('-', ''));
    expect(linhas[0].codigo_hash).toBe(sha256(codigo.replaceAll('-', '')));
    expect(await acoesDeAuditoria()).toContain('agente_codigo_gerado');

    // The record knows an open code exists, but never gives it back.
    const ficha = await t.app.inject({
      method: 'GET',
      url: `/api/maquinas/${maquina.id}/agente`,
      cookies: tecnico,
    });
    expect(ficha.statusCode).toBe(200);
    expect(ficha.json().codigoAberto.expiraEm).toBe(expiraEm);
    expect(ficha.body).not.toContain(codigo.replaceAll('-', ''));
  });

  it('a new code replaces the previous one, which stops working', async () => {
    const antigo = await gerarCodigo(t.app, tecnico, maquina.id);
    const novo = await gerarCodigo(t.app, tecnico, maquina.id);
    expect((await new AgenteFalso(t.app).registrar(antigo)).statusCode).toBe(400);
    expect((await new AgenteFalso(t.app).registrar(novo)).statusCode).toBe(201);
  });

  it('the team can revoke an open code', async () => {
    const codigo = await gerarCodigo(t.app, tecnico, maquina.id);
    const r = await t.app.inject({
      method: 'DELETE',
      url: `/api/maquinas/${maquina.id}/agente/codigo`,
      cookies: tecnico,
      headers: { origin: 'http://localhost:5173' },
    });
    expect(r.json()).toEqual({ revogado: true });
    expect((await new AgenteFalso(t.app).registrar(codigo)).statusCode).toBe(400);
    expect(await acoesDeAuditoria()).toContain('agente_codigo_revogado');
  });

  it('cannot be generated for a deactivated machine', async () => {
    await owner.db.update(maquinas).set({ ativo: false }).where(eq(maquinas.id, maquina.id));
    const r = await post(t.app, `/api/maquinas/${maquina.id}/agente/codigo`, {}, tecnico);
    expect(r.statusCode).toBe(409);
  });

  it('needs the permission to edit machines', async () => {
    const { cookies } = await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [cliente.id],
      individuais: [{ permissao: 'editar_maquinas', concedida: false }],
    });
    const r = await post(t.app, `/api/maquinas/${maquina.id}/agente/codigo`, {}, cookies);
    expect(r.statusCode).toBe(403);
    expect(await owner.pool.query('select 1 from codigos_registro')).toHaveProperty('rowCount', 0);
  });
});

describe('enrollment', () => {
  it('turns the code into a token: shown once, kept only as a hash, with the machine marked and the event written', async () => {
    const codigo = await gerarCodigo(t.app, tecnico, maquina.id);
    const agente = new AgenteFalso(t.app);
    // As a person types it: lower case and no dashes.
    const r = await agente.registrar(codigo.replaceAll('-', '').toLowerCase());
    expect(r.statusCode).toBe(201);
    const corpo = r.json<{ token: string; intervaloBatimentoSegundos: number }>();
    expect(corpo.token).toMatch(/^cba_[A-Za-z0-9_-]{43}$/);
    expect(corpo.intervaloBatimentoSegundos).toBe(300);

    const todas = JSON.stringify((await owner.pool.query('select * from agentes')).rows);
    expect(todas).not.toContain(corpo.token);
    const [linha] = (await owner.pool.query('select token_hash, versao from agentes')).rows;
    expect(linha.token_hash).toBe(sha256(corpo.token));
    expect(linha.versao).toBe('0.1.0');

    const m = await maquinaAtual();
    expect(m.statusAgente).toBe('com_agente');
    expect(m.ultimoContatoEm).not.toBeNull();
    const [evento] = await eventos('instalacao_agente');
    expect(evento?.autorId).toBeNull();
    expect(await acoesDeAuditoria()).toContain('agente_registrado');
    // Neither the token nor the code is in the logs or the audit.
    const rastro = t.logs.join('') + JSON.stringify(await owner.db.select().from(auditoria));
    expect(rastro).not.toContain(corpo.token);
    expect(rastro).not.toContain(codigo.replaceAll('-', ''));
  });

  it('a code works once', async () => {
    const codigo = await gerarCodigo(t.app, tecnico, maquina.id);
    expect((await new AgenteFalso(t.app).registrar(codigo)).statusCode).toBe(201);
    const outra = await new AgenteFalso(t.app, IMPRESSAO_B).registrar(codigo);
    expect(outra.statusCode).toBe(400);
  });

  it('an unknown, an expired and a used code get exactly the same answer', async () => {
    const usado = await gerarCodigo(t.app, tecnico, maquina.id);
    await new AgenteFalso(t.app).registrar(usado);
    const vencido = await gerarCodigo(t.app, tecnico, maquina.id);
    await owner.pool.query(
      `update codigos_registro set expira_em = now() - interval '1 second', criado_em = now() - interval '25 hours' where usado_em is null`,
    );
    const respostas = [
      await new AgenteFalso(t.app).registrar('AAAA-BBBB-CCCC-DDDD'.replace(/[ABCD]/g, 'K')),
      await new AgenteFalso(t.app).registrar(vencido),
      await new AgenteFalso(t.app).registrar(usado),
    ];
    expect(respostas.map((r) => r.statusCode)).toEqual([400, 400, 400]);
    expect(new Set(respostas.map((r) => r.body)).size).toBe(1);
  });

  it('five wrong codes block the address for 15 minutes, even for a correct code; other addresses are not affected', async () => {
    const codigo = await gerarCodigo(t.app, tecnico, maquina.id);
    const agente = new AgenteFalso(t.app);
    for (let i = 0; i < 5; i++) {
      const r = await agente.registrar('KKKK-KKKK-KKKK-KKKK', '10.1.1.1');
      expect(r.statusCode).toBe(400);
    }
    const bloqueado = await agente.registrar(codigo, '10.1.1.1');
    expect(bloqueado.statusCode).toBe(429);
    expect((await agente.registrar(codigo, '10.2.2.2')).statusCode).toBe(201);
  });

  it('refuses a malformed body: unknown key, bad code, bad fingerprint', async () => {
    const enviar = (payload: object) =>
      t.app.inject({ method: 'POST', url: '/api/agente/registrar', payload });
    const base = { codigo: 'KKKK-KKKK-KKKK-KKKK', impressao: 'a'.repeat(64), versao: '0.1.0' };
    expect((await enviar({ ...base, maquinaId: maquina.id })).statusCode).toBe(400);
    expect((await enviar({ ...base, codigo: 'curto' })).statusCode).toBe(400);
    expect((await enviar({ ...base, impressao: 'XYZ' })).statusCode).toBe(400);
  });

  it('a new enrollment on the same machine replaces the old agent, whose token stops working', async () => {
    const antigo = await agenteRegistrado();
    const novo = new AgenteFalso(t.app, IMPRESSAO_B);
    await novo.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquina.id));
    expect((await antigo.batimento()).statusCode).toBe(401);
    expect((await novo.batimento()).statusCode).toBe(200);
    const revogacoes = await eventos('revogacao_agente');
    expect(revogacoes.map((e) => e.dadosNovos)).toEqual([{ motivo: 'substituido' }]);
  });
});

describe('heartbeat', () => {
  it('marks the machine alive and records the agent version', async () => {
    const agente = await agenteRegistrado();
    await owner.pool.query(`update maquinas set ultimo_contato_em = now() - interval '1 hour'`);
    const r = await agente.batimento({ versao: '0.2.0' });
    expect(r.statusCode).toBe(200);
    const m = await maquinaAtual();
    expect(Date.now() - m.ultimoContatoEm!.getTime()).toBeLessThan(10_000);
    expect(estadoDoAgente(m.statusAgente, m.ultimoContatoEm)).toBe('online');
    expect((await owner.pool.query('select versao from agentes')).rows[0].versao).toBe('0.2.0');
  });

  it('online turns offline after 15 minutes without contact (derived, not stored)', async () => {
    await agenteRegistrado();
    const m = await maquinaAtual();
    const agora = m.ultimoContatoEm!.getTime();
    expect(estadoDoAgente('com_agente', m.ultimoContatoEm, new Date(agora + 14 * 60_000))).toBe(
      'online',
    );
    expect(estadoDoAgente('com_agente', m.ultimoContatoEm, new Date(agora + 16 * 60_000))).toBe(
      'offline',
    );
    expect(estadoDoAgente('sem_agente', null)).toBe('sem_agente');
  });

  it('answers 401 without a token, with a malformed one, with an unknown one, and without the fingerprint', async () => {
    const agente = await agenteRegistrado();
    const chamar = (headers: Record<string, string>) =>
      t.app.inject({
        method: 'POST',
        url: '/api/agente/batimento',
        payload: { versao: '0.1.0' },
        headers,
      });
    const bom = `Bearer ${agente.token}`;
    const impressao = agente.impressao;
    expect((await chamar({})).statusCode).toBe(401);
    expect((await chamar({ authorization: bom })).statusCode).toBe(401);
    expect(
      (await chamar({ authorization: 'Bearer lixo', 'x-agente-impressao': impressao })).statusCode,
    ).toBe(401);
    expect(
      (
        await chamar({
          authorization: `Bearer cba_${'x'.repeat(43)}`,
          'x-agente-impressao': impressao,
        })
      ).statusCode,
    ).toBe(401);
    expect((await chamar({ authorization: bom, 'x-agente-impressao': impressao })).statusCode).toBe(
      200,
    );
  });

  it('a heartbeat creates no inventory version and no machine event: only the last contact moves', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario();
    const versoes = () =>
      owner.pool
        .query('select count(*)::int as n from inventario_snapshot')
        .then((r) => r.rows[0].n);
    const eventosDaMaquina = () =>
      owner.pool.query('select count(*)::int as n from eventos_maquina').then((r) => r.rows[0].n);
    const antes = {
      versoes: await versoes(),
      eventos: await eventosDaMaquina(),
      campos: (await maquinaAtual()).camposColetados,
    };
    await owner.pool.query("update maquinas set ultimo_contato_em = now() - interval '1 hour'");
    for (let i = 0; i < 3; i++) expect((await agente.batimento()).statusCode).toBe(200);
    expect(await versoes()).toBe(antes.versoes);
    expect(await eventosDaMaquina()).toBe(antes.eventos);
    const m = await maquinaAtual();
    expect(m.camposColetados).toEqual(antes.campos);
    expect(Date.now() - m.ultimoContatoEm!.getTime()).toBeLessThan(10_000);
  });

  it('refuses extra keys in the body', async () => {
    const agente = await agenteRegistrado();
    expect((await agente.batimento({ versao: '0.1.0', usuarios: ['x'] })).statusCode).toBe(400);
  });
});

describe('inventory', () => {
  it('is stored, updates the machine record and says which values came from the agent', async () => {
    const agente = await agenteRegistrado();
    const r = await agente.inventario();
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ gravado: true });
    const m = await maquinaAtual();
    expect(m.serial).toBe('SN-EXEMPLO-001');
    expect(m.usuarioAtual).toBe('maria.financeiro');
    expect(m.sistemaOperacional).toBe('Windows 11 Pro 23H2 (build 22631.4317)');
    expect(m.ipInterno).toBe('192.168.1.25');
    expect(m.anydeskId).toBe('123456789');
    expect(m.camposColetados).toEqual([
      'anydesk_id',
      'ip_interno',
      'serial',
      'sistema_operacional',
      'usuario_atual',
    ]);
    const [snap] = (await owner.pool.query('select dados, cliente_id from inventario_snapshot'))
      .rows;
    expect(snap.cliente_id).toBe(cliente.id);
    expect(snap.dados.rede.macPrincipal).toBe('AA:BB:CC:DD:EE:01');
  });

  it('writes the machine history (troca_*) with no author, as the system does', async () => {
    await owner.db
      .update(maquinas)
      .set({ usuarioAtual: 'antigo', ipInterno: '10.0.0.9' })
      .where(eq(maquinas.id, maquina.id));
    const agente = await agenteRegistrado();
    await agente.inventario();
    // The fixture's own change (by the owner) is in the history too: look at the agent's.
    const troca = (await eventos('troca_usuario')).find(
      (e) => (e.dadosNovos as { usuario_atual: string }).usuario_atual === 'maria.financeiro',
    );
    expect(troca?.autorId).toBeNull();
    expect(troca?.dadosAnteriores).toEqual({ usuario_atual: 'antigo' });
    expect(troca?.dadosNovos).toEqual({ usuario_atual: 'maria.financeiro' });
    expect((await eventos('troca_ip')).map((e) => e.dadosNovos)).toContainEqual({
      ip_interno: '192.168.1.25',
    });
  });

  it('the collected value wins over a manual one, but a typed serial is never replaced and an empty value never erases', async () => {
    await owner.db
      .update(maquinas)
      .set({ serial: 'DIGITADO-A-MAO', usuarioAtual: 'manual' })
      .where(eq(maquinas.id, maquina.id));
    const agente = await agenteRegistrado();
    await agente.inventario(
      inventarioExemplo({ anydesk: { id: null }, usuario: { contaAtual: null } }),
    );
    const m = await maquinaAtual();
    expect(m.serial).toBe('DIGITADO-A-MAO');
    expect(m.usuarioAtual).toBe('manual');
    expect(m.camposColetados).not.toContain('serial');
    expect(m.camposColetados).not.toContain('usuario_atual');
  });

  it('a serial already used by another machine of the same customer is not taken', async () => {
    await criarMaquina(cliente, { nome: 'OUTRA', serial: 'SN-EXEMPLO-001' });
    const agente = await agenteRegistrado();
    expect((await agente.inventario()).statusCode).toBe(200);
    expect((await maquinaAtual()).serial).toBeNull();
  });

  it('a manual edit of a collected field takes it off the "collected" list', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario();
    const r = await t.app.inject({
      method: 'PATCH',
      url: `/api/maquinas/${maquina.id}`,
      payload: { ipInterno: '10.9.9.9' },
      cookies: tecnico,
      headers: { origin: 'http://localhost:5173' },
    });
    expect(r.statusCode).toBe(204);
    const m = await maquinaAtual();
    expect(m.ipInterno).toBe('10.9.9.9');
    expect(m.camposColetados).not.toContain('ip_interno');
    expect(m.camposColetados).toContain('serial');
  });

  it('the same send key is not stored twice, and an identical content is not stored again (only the stable part counts)', async () => {
    const agente = await agenteRegistrado();
    const chave = '11111111-1111-4111-8111-111111111111';
    expect((await agente.inventario(inventarioExemplo(), { chave })).json()).toEqual({
      gravado: true,
    });
    expect((await agente.inventario(inventarioExemplo(), { chave })).json()).toEqual({
      gravado: false,
    });
    // Another key, same stable content, different uptime and free space: nothing new.
    const outro = inventarioExemplo();
    outro.agente.segundosAtivo = 99_999;
    outro.hardware.discos[0]!.livreBytes = 1;
    expect((await agente.inventario(outro)).json()).toEqual({ gravado: false });
    expect((await owner.pool.query('select 1 from inventario_snapshot')).rowCount).toBe(1);
    // A real change is stored.
    const mudou = inventarioExemplo();
    mudou.software.push({ nome: 'Novo programa', versao: '1.0', editor: 'Alguém' });
    expect((await agente.inventario(mudou)).json()).toEqual({ gravado: true });
    expect((await owner.pool.query('select 1 from inventario_snapshot')).rowCount).toBe(2);
  });

  it('a hardware change writes troca_hardware; free space and software do not', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario();
    const software = inventarioExemplo();
    software.software.push({ nome: 'Outro', versao: null, editor: null });
    await agente.inventario(software);
    expect(await eventos('troca_hardware')).toHaveLength(0);
    const memoria = inventarioExemplo();
    memoria.hardware.memoriaTotalBytes = 34_359_738_368;
    await agente.inventario(memoria);
    const [troca] = await eventos('troca_hardware');
    expect(troca?.dadosAnteriores).toMatchObject({ memoria_total_bytes: 17_179_869_184 });
    expect(troca?.dadosNovos).toMatchObject({ memoria_total_bytes: 34_359_738_368 });
  });

  it('refuses anything that is not on the approved list', async () => {
    const agente = await agenteRegistrado();
    const base = inventarioExemplo();
    const casos: unknown[] = [
      { ...base, processos: [{ nome: 'chrome.exe', linhaDeComando: 'x' }] },
      { ...base, usuario: { contaAtual: 'a', contas: ['b', 'c'] } },
      { ...base, servicos: [{ nome: 'Spooler', estado: 'rodando', caminho: 'C:\\x.exe' }] },
      { ...base, software: [{ nome: 'A', versao: null, editor: null, caminho: 'C:\\A' }] },
      { ...base, rede: { macPrincipal: 'AA:BB:CC:DD:EE:01', ipv4: [], macs: ['x'] } },
      { ...base, anydesk: { id: '123456789', senha: 'segredo' } },
      { ...base, anydesk: { id: 'abc123' } },
      { ...base, rede: { macPrincipal: 'zz', ipv4: [] } },
    ];
    for (const caso of casos) {
      const r = await agente.inventario(caso);
      expect(r.statusCode, JSON.stringify(caso).slice(0, 80)).toBe(400);
    }
    expect((await owner.pool.query('select 1 from inventario_snapshot')).rowCount).toBe(0);
  });

  it('refuses an inventory over 512 KB, and a collection time in the future or too old', async () => {
    const agente = await agenteRegistrado();
    const grande = inventarioExemplo();
    grande.software = Array.from({ length: 3000 }, (_, i) => ({
      nome: `Programa ${i} ${'x'.repeat(240)}`,
      versao: '1'.repeat(100),
      editor: 'e'.repeat(190),
    }));
    expect([400, 413]).toContain((await agente.inventario(grande)).statusCode);
    const futuro = new Date(Date.now() + 3_600_000).toISOString();
    expect((await agente.inventario(inventarioExemplo(), { coletadoEm: futuro })).statusCode).toBe(
      400,
    );
    const velho = new Date(Date.now() - 9 * 86_400_000).toISOString();
    expect((await agente.inventario(inventarioExemplo(), { coletadoEm: velho })).statusCode).toBe(
      400,
    );
  });

  it('a delayed delivery (an old collection time within 8 days) is accepted', async () => {
    const agente = await agenteRegistrado();
    const ontem = new Date(Date.now() - 86_400_000).toISOString();
    expect((await agente.inventario(inventarioExemplo(), { coletadoEm: ontem })).statusCode).toBe(
      200,
    );
  });

  it('the team reads the latest inventory, and the read is audited without the content', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario();
    const r = await t.app.inject({
      method: 'GET',
      url: `/api/maquinas/${maquina.id}/inventario`,
      cookies: tecnico,
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().inventario.dados.software).toHaveLength(2);
    const linhas = await owner.db.select().from(auditoria);
    const leitura = linhas.find((l) => l.acao === 'dado_sensivel_visualizado');
    expect(leitura?.detalhes).toMatchObject({ campo: 'inventario_maquina' });
    expect(JSON.stringify(linhas)).not.toContain('AA:BB:CC:DD:EE:01');
    expect(JSON.stringify(linhas)).not.toContain('123456789');
  });
});

describe('the inventory after a revocation', () => {
  const ler = () =>
    t.app.inject({
      method: 'GET',
      url: `/api/maquinas/${maquina.id}/inventario`,
      cookies: tecnico,
    });

  it('a valid agent returns its inventory; a revoked one returns 200 with null (not 404), and the read is still audited', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario();
    const antes = await ler();
    expect(antes.statusCode).toBe(200);
    expect(antes.json().inventario.dados.software).toHaveLength(2);

    await post(t.app, `/api/maquinas/${maquina.id}/agente/revogar`, {}, tecnico);
    const depois = await ler();
    expect(depois.statusCode).toBe(200);
    expect(depois.json()).toEqual({ inventario: null });
    // The data is still stored (history is insert-only): it only stops being shown.
    const guardados = await owner.pool.query('select count(*)::int as n from inventario_snapshot');
    expect(guardados.rows[0].n).toBe(1);
    const leituras = (await owner.db.select().from(auditoria)).filter(
      (l) => l.acao === 'dado_sensivel_visualizado',
    );
    expect(leituras).toHaveLength(2);
  });

  it('an agent registered after the revocation does not see the inventory of the old one, only its own', async () => {
    const antigo = await agenteRegistrado();
    await antigo.inventario();
    await post(t.app, `/api/maquinas/${maquina.id}/agente/revogar`, {}, tecnico);

    const novo = await agenteRegistrado(IMPRESSAO_B);
    expect((await ler()).json()).toEqual({ inventario: null });

    // Different content, as a real second install would have (the server does not store the same content twice).
    await novo.inventario(
      inventarioExemplo({
        sistema: {
          nome: 'Windows 11 Pro',
          versao: '23H2',
          build: '22631.9999',
          arquitetura: 'x64',
        },
      }),
    );
    const r = await ler();
    expect(r.statusCode).toBe(200);
    expect(r.json().inventario.dados.sistema.build).toBe('22631.9999');
    // Two snapshots stay stored (one per agent); the one shown is the new agent's.
    const guardados = await owner.pool.query(
      'select count(distinct agente_id)::int as agentes, count(*)::int as n from inventario_snapshot',
    );
    expect(guardados.rows[0]).toEqual({ agentes: 2, n: 2 });
  });

  it('a clone detected by the server hides the inventory too', async () => {
    const agente = await agenteRegistrado();
    await agente.inventario();
    expect((await agente.comoOutraMaquina(IMPRESSAO_B).batimento()).statusCode).toBe(401);
    expect((await ler()).json()).toEqual({ inventario: null });
  });
});

describe('revocation and clones', () => {
  it('the team revokes the agent: the token stops working at once, with the event, the audit and the status', async () => {
    const agente = await agenteRegistrado();
    const r = await post(t.app, `/api/maquinas/${maquina.id}/agente/revogar`, {}, tecnico);
    expect(r.json()).toEqual({ revogado: true });
    expect((await agente.batimento()).statusCode).toBe(401);
    expect((await agente.inventario()).statusCode).toBe(401);
    expect((await maquinaAtual()).statusAgente).toBe('sem_agente');
    const [evento] = await eventos('revogacao_agente');
    expect(evento?.dadosNovos).toEqual({ motivo: 'equipe' });
    expect(evento?.autorId).not.toBeNull();
    expect(await acoesDeAuditoria()).toContain('agente_revogado');
    // Nothing to revoke the second time.
    const de_novo = await post(t.app, `/api/maquinas/${maquina.id}/agente/revogar`, {}, tecnico);
    expect(de_novo.json()).toEqual({ revogado: false });
  });

  it('the same token from a machine with another fingerprint is a clone: refused, revoked, and the team is told', async () => {
    const agente = await agenteRegistrado();
    const clone = agente.comoOutraMaquina(IMPRESSAO_B);
    expect((await clone.batimento()).statusCode).toBe(401);
    // The revocation was kept (the 401 came AFTER the transaction ended).
    expect((await agente.batimento()).statusCode).toBe(401);
    expect((await maquinaAtual()).statusAgente).toBe('sem_agente');
    const [evento] = await eventos('revogacao_agente');
    expect(evento?.dadosNovos).toEqual({ motivo: 'clone' });
    expect(await acoesDeAuditoria()).toContain('agente_clone_detectado');
  });

  it("a person's session cookie sent along with the token is ignored: what the agent writes has no author", async () => {
    const agente = await agenteRegistrado();
    const r = await t.app.inject({
      method: 'POST',
      url: '/api/agente/inventario',
      payload: {
        chaveEnvio: '55555555-5555-4555-8555-555555555555',
        coletadoEm: new Date().toISOString(),
        dados: inventarioExemplo(),
      },
      cookies: tecnico,
      headers: {
        authorization: `Bearer ${agente.token}`,
        'x-agente-impressao': agente.impressao,
      },
    });
    expect(r.statusCode).toBe(200);
    const autores = await owner.pool.query(
      `select distinct autor_id from eventos_maquina where tipo in ('troca_usuario', 'troca_ip', 'troca_sistema', 'troca_anydesk')`,
    );
    expect(autores.rows).toEqual([{ autor_id: null }]);
  });

  it('a deactivated machine no longer accepts its agent', async () => {
    const agente = await agenteRegistrado();
    await owner.db.update(maquinas).set({ ativo: false }).where(eq(maquinas.id, maquina.id));
    expect((await agente.batimento()).statusCode).toBe(401);
  });
});
