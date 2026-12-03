// Mass-drop fleet watcher (2026-12-03, migration 0070; docs/superpowers/plans/2026-12-03-alertas-da-frota.md): samples once a minute, compares
// with the sample of 15 minutes ago, sends one text through the Telegram and records it (sent, simulated or failed), at most once per hour.
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { executarTarefas } from '../src/chamados/tarefas.js';
import { vigiarQuedaEmMassa } from '../src/frota/vigia-queda.js';
import { TelegramFalso } from '../src/chamados/telegram.js';
import { comoApp, criarCliente, criarMaquina, criarUsuario, encerrarConexoes, erroDoBanco, limparBanco, owner, sistema } from './helpers/db.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let telegram: TelegramFalso;
const APP = 'https://x.test';

async function maquinasOnline(c: Cliente, n: number) {
  for (let i = 0; i < n; i++) await criarMaquina(c, { statusAgente: 'com_agente', ultimoContatoEm: new Date() });
}
/** Puts every online machine of the customer offline (the last contact was an hour ago). */
async function derrubar(c: Cliente, quantas: number) {
  await owner.db.execute(sql`
    update maquinas set ultimo_contato_em = now() - interval '1 hour'
    where id in (select id from maquinas where cliente_id = ${c.id} and ultimo_contato_em > now() - interval '15 minutes' limit ${quantas})`);
}
/** Moves the samples taken so far `minutos` into the past (the job runs once a minute; the test cannot wait 15 minutes). */
async function envelhecer(minutos: number) {
  await owner.db.execute(sql`update frota_amostras set agora = agora - make_interval(mins => ${minutos})`);
}
const passo = () => vigiarQuedaEmMassa({ db: sistema.db, telegram, appUrl: APP });
const alertas = async () =>
  (await owner.db.execute<{ chave: string; modo: string; motivo_falha: string | null; texto: string }>(sql`select chave, modo, motivo_falha, texto from alertas_da_frota order by criado_em`)).rows;

beforeEach(async () => {
  await limparBanco();
  await owner.db.execute(sql`truncate frota_amostras, alertas_da_frota`);
  telegram = new TelegramFalso();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Escritório B');
});

describe('vigiarQuedaEmMassa', () => {
  it('sends one text when 8 of 10 machines of a customer stop in 15 minutes, with only counts and the name', async () => {
    await maquinasOnline(a, 10);
    await passo(); // sample "before"
    await envelhecer(15);
    await derrubar(a, 8);
    await passo();
    const r = await alertas();
    expect(r.map((x) => [x.chave, x.modo])).toEqual([[`cliente:${a.id}`, 'enviado']]);
    expect(telegram.mensagens).toEqual([
      `Queda no cliente Hospital A: 8 de 10 máquinas pararam de responder em 15 min (80,0%).\n${APP}/frota`,
    ]);
  });

  it('alerts the whole fleet too when 11 of 50 stop (22%), and the customer does not reach its own limit', async () => {
    await maquinasOnline(a, 25);
    await maquinasOnline(b, 25);
    await passo();
    await envelhecer(15);
    await derrubar(a, 6);
    await derrubar(b, 5);
    await passo();
    expect((await alertas()).map((x) => x.chave)).toEqual(['geral']);
  });

  it('does not repeat the same alert within one hour, and sends it again after', async () => {
    await maquinasOnline(a, 10);
    await passo();
    await envelhecer(15);
    await derrubar(a, 8);
    await passo();
    await passo(); // the next minute: same drop, same samples
    expect(await alertas()).toHaveLength(1);
    await owner.db.execute(sql`update alertas_da_frota set criado_em = now() - interval '61 minutes'`);
    await passo();
    expect(await alertas()).toHaveLength(2);
  });

  it('records a failure with a short code and tries again at the next pass without duplicating the sent one', async () => {
    await maquinasOnline(a, 10);
    await passo();
    await envelhecer(15);
    await derrubar(a, 8);
    telegram.falharProximas = 1;
    await passo();
    await passo();
    await passo();
    const r = await alertas();
    expect(r.map((x) => [x.modo, x.motivo_falha])).toEqual([
      ['falhou', 'http_502'],
      ['enviado', null],
    ]);
  });

  it('does nothing when there is no sample from about 15 minutes ago', async () => {
    await maquinasOnline(a, 10);
    await passo();
    await envelhecer(3); // too recent to compare
    await derrubar(a, 10);
    await passo();
    expect(await alertas()).toEqual([]);
    expect(telegram.mensagens).toEqual([]);
  });

  it('does nothing and does not fail with no machines at all', async () => {
    await passo();
    await envelhecer(15);
    await passo();
    expect(await alertas()).toEqual([]);
  });

  it('never reads a customer of another name into the text', async () => {
    await maquinasOnline(a, 10);
    await maquinasOnline(b, 3);
    await passo();
    await envelhecer(15);
    await derrubar(a, 8);
    await derrubar(b, 3);
    await passo();
    expect(telegram.mensagens.join('\n')).not.toContain('Escritório B');
  });
});

describe('database access', () => {
  it('keeps the samples 30 days at most', async () => {
    await maquinasOnline(a, 1);
    await passo();
    await owner.db.execute(sql`update frota_amostras set agora = now() - interval '31 days'`);
    await passo();
    const n = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from frota_amostras where agora < now() - interval '30 days'`);
    expect(n.rows[0]?.n).toBe(0);
  });

  it('is closed to the application and to the team: no read, no write, no function', async () => {
    const u = await criarUsuario({ perfis: ['admin'] });
    const lerAmostras = await erroDoBanco(comoApp(u.id, (tx) => tx.execute(sql`select * from frota_amostras`)));
    const lerAlertas = await erroDoBanco(comoApp(u.id, (tx) => tx.execute(sql`select * from alertas_da_frota`)));
    const funcao = await erroDoBanco(comoApp(u.id, (tx) => tx.execute(sql`select frota_amostra_registrar(30)`)));
    expect([lerAmostras, lerAlertas, funcao].every((e) => /permission denied/.test(e))).toBe(true);
  });

  it('is insert only for the job: it cannot read, change or delete the rows directly', async () => {
    for (const comando of [
      'select * from alertas_da_frota',
      "update alertas_da_frota set texto = 'x'",
      'delete from alertas_da_frota',
      'delete from frota_amostras',
    ]) {
      expect(await erroDoBanco(sistema.db.execute(sql.raw(comando)))).toMatch(/permission denied/);
    }
  });

  it('refuses a text that is not a short code in the failure reason', async () => {
    await expect(
      sistema.db.execute(sql`select frota_alerta_registrar('geral', 'geral', 'texto', 'falhou', 'https://api.telegram.org/bot123:abc')`),
    ).rejects.toThrow();
  });
});

describe('inside the scheduled jobs', () => {
  const tarefas = (frotaVigiaAtivo?: boolean) =>
    executarTarefas({ db: sistema.db, telegram, appUrl: APP, maxTentativas: 5, frotaVigiaAtivo });
  const amostras = async () => (await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from frota_amostras`)).rows[0]?.n;

  it('takes a sample every pass when the watcher is on', async () => {
    await tarefas(true);
    expect(await amostras()).toBe(1);
  });

  it('does nothing when the watcher is off', async () => {
    await tarefas(false);
    expect(await amostras()).toBe(0);
  });

  it('reports a failure of the watcher (it is the LAST job, so it never stops the others)', async () => {
    await owner.db.execute(sql`revoke execute on function frota_amostra_registrar(integer) from glpi_sistema`);
    try {
      await expect(tarefas(true)).rejects.toThrow();
    } finally {
      await owner.db.execute(sql`grant execute on function frota_amostra_registrar(integer) to glpi_sistema`);
    }
  });
});
