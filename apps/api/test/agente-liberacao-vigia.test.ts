// The job that checks the release every minute and tells the Telegram once when it paused (2026-12-03): the text carries platform, version
// and counts only; a failure of the Telegram never undoes the pause; and the check runs even with the fleet watcher switched off.
import { textoDaPausa } from '@glpi/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { conferirLiberacao } from '../src/agente/liberacao-vigia.js';
import { TelegramFalso } from '../src/chamados/telegram.js';
import { executarTarefas } from '../src/chamados/tarefas.js';
import { criarPiloto, maquinaAtualizada, publicarVersao } from './helpers/piloto.js';
import { criarCliente, criarUsuario, encerrarConexoes, limparBanco, owner, sistema } from './helpers/db.js';

afterAll(encerrarConexoes);

const APP = 'https://x.test';
let telegram: TelegramFalso;
let pilotoId: string;

const alertas = async () =>
  (await owner.db.execute<{ chave: string; tipo: string; modo: string; motivo_falha: string | null; texto: string }>(
    sql`select chave, tipo, modo, motivo_falha, texto from alertas_da_frota order by criado_em`,
  )).rows;
const estado = async () => (await owner.db.execute<{ estado: string }>(sql`select estado from agente_pilotos where id = ${pilotoId}::uuid`)).rows[0]?.estado;

beforeEach(async () => {
  await limparBanco();
  await owner.db.execute(sql`truncate agente_pilotos, agente_distribuicao, frota_amostras, alertas_da_frota cascade`);
  telegram = new TelegramFalso();
  const a = await criarCliente('Hospital A');
  const admin = (await criarUsuario({ perfis: ['admin'] })).id;
  const v07 = await publicarVersao('0.7.0');
  pilotoId = await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: null }] });
  await owner.db.execute(sql`update agente_pilotos set medir_desde = now() - interval '5 hours' where id = ${pilotoId}::uuid`);
  for (let i = 0; i < 3; i++) await maquinaAtualizada(a, { semSinalHa: 40 });
  await maquinaAtualizada(a);
});

describe('conferirLiberacao', () => {
  it('tells the Telegram once, with the exact text, and records it', async () => {
    await conferirLiberacao({ db: sistema.db, telegram, appUrl: APP });
    const texto = textoDaPausa({ tipo: 'piloto', plataforma: 'windows-amd64', versao: '0.7.0', atualizaram: 4, semSinal: 3 }, APP);
    expect(telegram.mensagens).toEqual([texto]);
    expect(texto).not.toContain('Hospital');
    expect(await alertas()).toEqual([{ chave: `liberacao:${pilotoId}`, tipo: 'liberacao', modo: 'enviado', motivo_falha: null, texto }]);
    await conferirLiberacao({ db: sistema.db, telegram, appUrl: APP });
    expect(telegram.mensagens).toHaveLength(1);
  });

  it('keeps the pause when the Telegram fails, recording only a short code', async () => {
    telegram.falharProximas = 1;
    await conferirLiberacao({ db: sistema.db, telegram, appUrl: APP });
    expect(await estado()).toBe('pausado');
    const r = await alertas();
    expect(r.map((x) => [x.modo, x.motivo_falha])).toEqual([['falhou', 'http_502']]);
  });

  it('does nothing when nothing paused', async () => {
    await owner.db.execute(sql`update agente_pilotos set estado = 'encerrado'`);
    await conferirLiberacao({ db: sistema.db, telegram, appUrl: APP });
    expect(telegram.mensagens).toEqual([]);
    expect(await alertas()).toEqual([]);
  });
});

describe('inside the scheduled jobs', () => {
  it('runs even with the fleet watcher switched off (the pause is a protection)', async () => {
    await executarTarefas({ db: sistema.db, telegram, appUrl: APP, maxTentativas: 5, frotaVigiaAtivo: false });
    expect(await estado()).toBe('pausado');
    expect(telegram.mensagens).toHaveLength(1);
  });
});
