// What the agent is OFFERED while a pilot exists (2026-12-03, migration 0071): the offer, the file and the hint of the heartbeat all follow
// the pilot for its targets and the stable version for everybody else; a paused pilot offers nothing; a version that is not greater than the
// one the machine already has is never offered (the agent would refuse it and record a "recusada").
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { agentes } from '../src/db/schema.js';
import { criarPiloto, definirEstavel, publicarVersao } from './helpers/piloto.js';
import { comoApp, criarCliente, criarMaquina, criarUsuario, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
type Ag = { token: string; impressao: string; maquinaId: string };
const hex64 = () => (randomUUID() + randomUUID()).replaceAll('-', '');
const PLAT = 'windows-amd64';

let a: Cliente;
let b: Cliente;
let admin: string;
let v06: string;
let v07: string;

async function novoAgente(c: Cliente, versao = '0.5.0', plataforma = PLAT): Promise<Ag> {
  const m = await criarMaquina(c, { statusAgente: 'com_agente', ultimoContatoEm: new Date() });
  const token = hex64();
  const impressao = hex64();
  await owner.db.insert(agentes).values({ maquinaId: m.id, clienteId: c.id, tokenHash: token, impressaoHash: impressao, versao, plataforma });
  return { token, impressao, maquinaId: m.id };
}

/** What the three functions answer for this agent: the version offered (or null) and whether the file of `pedida` is served. */
async function ve(ag: Ag, pedida: string, plataforma = PLAT) {
  const oferta = await comoApp(null, (tx) =>
    tx.execute<{ estado: string; manifesto: string | null }>(sql`select * from agente_atualizacao_oferta(${ag.token}, ${ag.impressao}, ${plataforma})`),
  );
  const arquivo = await comoApp(null, (tx) =>
    tx.execute<{ estado: string }>(sql`select * from agente_atualizacao_arquivo(${ag.token}, ${ag.impressao}, ${plataforma}, ${pedida})`),
  );
  const dica = await comoApp(null, (tx) => tx.execute<{ v: string | null }>(sql`select agente_dica_de_atualizacao(${ag.token}, ${ag.impressao}, '0.5.0') as v`));
  const o = oferta.rows[0];
  return {
    estado: o?.estado,
    versaoOferecida: o?.manifesto ? (JSON.parse(o.manifesto) as { versao: string }).versao : null,
    arquivo: arquivo.rows[0]?.estado,
    dica: dica.rows[0]?.v ?? null,
  };
}
const estado = (id: string, e: string) => owner.db.execute(sql`update agente_pilotos set estado = ${e} where id = ${id}::uuid`);

beforeEach(async () => {
  await limparBanco();
  await owner.db.execute(sql`truncate agente_pilotos, agente_distribuicao cascade`);
  a = await criarCliente('Hospital A');
  b = await criarCliente('Escritório B');
  admin = (await criarUsuario({ perfis: ['admin'] })).id;
  v06 = await publicarVersao('0.6.0');
  v07 = await publicarVersao('0.7.0');
  await definirEstavel(v06);
});

describe('with an active pilot', () => {
  it('a targeted machine gets the pilot (offer, file and hint) and any other machine keeps the stable version', async () => {
    const alvo = await novoAgente(a);
    const fora = await novoAgente(b);
    await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: alvo.maquinaId }] });
    expect(await ve(alvo, '0.7.0')).toEqual({ estado: 'oferta', versaoOferecida: '0.7.0', arquivo: 'ok', dica: '0.7.0' });
    expect(await ve(fora, '0.7.0')).toEqual({ estado: 'oferta', versaoOferecida: '0.6.0', arquivo: 'nao_encontrado', dica: '0.6.0' });
    expect((await ve(fora, '0.6.0')).arquivo).toBe('ok');
  });

  it('a whole customer target covers a machine that is created after the pilot, and a machine of the same customer in the list changes nothing', async () => {
    const antes = await novoAgente(a);
    await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: null }, { clienteId: a.id, maquinaId: antes.maquinaId }] });
    const depois = await novoAgente(a);
    expect((await ve(antes, '0.7.0')).versaoOferecida).toBe('0.7.0');
    expect((await ve(depois, '0.7.0')).versaoOferecida).toBe('0.7.0');
    expect((await ve(await novoAgente(b), '0.7.0')).versaoOferecida).toBe('0.6.0');
  });

  it('an agent of another platform never sees the pilot of this one', async () => {
    const legado = await novoAgente(a, '0.5.0', 'windows-legado-386');
    await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: null }] });
    expect(await ve(legado, '0.7.0', 'windows-legado-386')).toMatchObject({ estado: 'nenhuma', dica: null });
  });
});

describe('when the pilot is not active', () => {
  it('a paused pilot offers NOTHING to its targets (not even the stable version); the others are not affected', async () => {
    const alvo = await novoAgente(a);
    const fora = await novoAgente(b);
    const id = await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: alvo.maquinaId }] });
    await estado(id, 'pausado');
    expect(await ve(alvo, '0.7.0')).toEqual({ estado: 'nenhuma', versaoOferecida: null, arquivo: 'nao_encontrado', dica: null });
    expect((await ve(fora, '0.6.0')).versaoOferecida).toBe('0.6.0');
  });

  it('an ended or promoted pilot goes back to the stable version for its targets', async () => {
    const alvo = await novoAgente(a);
    const id = await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: alvo.maquinaId }] });
    await estado(id, 'encerrado');
    expect((await ve(alvo, '0.6.0')).versaoOferecida).toBe('0.6.0');
    await estado(id, 'promovido');
    expect((await ve(alvo, '0.6.0')).versaoOferecida).toBe('0.6.0');
  });
});

describe('a version that is not greater than the one of the machine', () => {
  it('is not offered: a machine already on the pilot version gets "nenhuma" once the pilot ended', async () => {
    const alvo = await novoAgente(a, '0.7.0');
    const id = await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: alvo.maquinaId }] });
    await estado(id, 'encerrado');
    expect(await ve(alvo, '0.6.0')).toEqual({ estado: 'nenhuma', versaoOferecida: null, arquivo: 'nao_encontrado', dica: null });
  });

  it('an agent already on the stable version gets "nenhuma", as before', async () => {
    expect((await ve(await novoAgente(a, '0.6.0'), '0.6.0')).estado).toBe('nenhuma');
  });
});

describe('the stable offer paused by itself', () => {
  it('offers nothing to machines that are not targets, and a target of an active pilot still gets the pilot', async () => {
    const alvo = await novoAgente(a);
    const fora = await novoAgente(b);
    await criarPiloto(admin, { versaoId: v07, alvos: [{ clienteId: a.id, maquinaId: alvo.maquinaId }] });
    await owner.db.execute(sql`update agente_distribuicao set pausa_automatica_em = now() where plataforma = ${PLAT}`);
    expect((await ve(fora, '0.6.0')).estado).toBe('nenhuma');
    expect((await ve(alvo, '0.7.0')).versaoOferecida).toBe('0.7.0');
  });
});
