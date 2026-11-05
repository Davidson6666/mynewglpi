// Deployment by customer code when two computers carry the SAME fingerprint (2026-11-05, migration 0045). A disk image copied to other
// PCs without Sysprep gives them the same MachineGuid (and often a placeholder BIOS), so their fingerprints are equal. The first rule
// ("same fingerprint = same machine") then swallowed the clones: ADM-3 never appeared, and installing it REVOKED the agent of ADM-1.
// The rule now also asks for the SAME computer name: the same fingerprint with another name is another machine, waiting for the team.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { codigosImplantacao, maquinas } from '../src/db/schema.js';
import { AgenteFalso, gerarCodigoImplantacao } from './helpers/agente-falso.js';
import {
  criarAppTeste,
  ORIGEM,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({
    config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

let cliente: Awaited<ReturnType<typeof criarCliente>>;
let gestor: Cookies;
let codigo: string;
beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  codigo = await gerarCodigoImplantacao(t.app, gestor, cliente.id, { limite: 50 });
});

const doCliente = () => owner.db.select().from(maquinas).where(eq(maquinas.clienteId, cliente.id));
const nomes = async () => (await doCliente()).map((m) => m.nome).sort();

/** One PC: the SAME fingerprint (the default of the fake agent) and the name of that computer. */
async function instalar(nome: string): Promise<AgenteFalso> {
  const a = new AgenteFalso(t.app);
  const r = await a.implantar(codigo, nome);
  expect(r.statusCode, r.body).toBe(201);
  a.token = r.json<{ token: string }>().token;
  return a;
}

describe('computadores com a mesma impressão digital (imagem de disco copiada)', () => {
  it('o clone com outro nome vira outra máquina e o agente da original continua valendo', async () => {
    const adm1 = await instalar('ADM-1');
    const adm3 = await instalar('ADM-3');
    expect(await nomes()).toEqual(['ADM-1', 'ADM-3']);
    expect((await doCliente()).every((m) => m.pendenteAprovacao)).toBe(true);
    // Neither agent was revoked: each one talks as its own machine.
    expect((await adm1.batimento()).statusCode).toBe(200);
    expect((await adm3.batimento()).statusCode).toBe(200);
    const revogados = (
      await owner.pool.query('select 1 from agentes where revogado_em is not null')
    ).rowCount;
    expect(revogados).toBe(0);
    // Each new machine uses one of the machines of the code.
    expect((await owner.db.select().from(codigosImplantacao))[0]?.usadas).toBe(2);
  });

  it('vários clones de uma vez: cada nome vira uma máquina', async () => {
    for (const n of ['RH-1', 'RH-2', 'RH-3', 'ADM-1', 'ADM-2', 'ADM-3']) await instalar(n);
    expect(await nomes()).toEqual(['ADM-1', 'ADM-2', 'ADM-3', 'RH-1', 'RH-2', 'RH-3']);
  });

  it('o mesmo computador instalado de novo com o MESMO nome continua reaproveitando a máquina', async () => {
    const primeiro = await instalar('PC-VENDAS');
    const segundo = await instalar('PC-VENDAS');
    expect(await doCliente()).toHaveLength(1);
    expect((await primeiro.batimento()).statusCode).toBe(401);
    expect((await segundo.batimento()).statusCode).toBe(200);
    expect((await owner.db.select().from(codigosImplantacao))[0]?.usadas).toBe(1);
  });

  it('maiúsculas e minúsculas não contam como nome diferente', async () => {
    await instalar('pc-vendas');
    await instalar('PC-VENDAS');
    expect(await doCliente()).toHaveLength(1);
  });

  it('computador renomeado antes de instalar de novo entra com o nome NOVO (a máquina antiga fica como está)', async () => {
    await instalar('DESKTOP-ANTIGO');
    await instalar('FARMACIA-01');
    expect(await nomes()).toEqual(['DESKTOP-ANTIGO', 'FARMACIA-01']);
  });

  it('o nome que a equipe deu no sistema não atrapalha: o que vale é o nome que o computador informou', async () => {
    await instalar('DESKTOP-9XQ');
    await owner.pool.query("update maquinas set nome = 'VENDAS' where cliente_id = $1", [
      cliente.id,
    ]);
    const de_novo = await instalar('DESKTOP-9XQ');
    const lista = await doCliente();
    expect(lista).toHaveLength(1);
    expect(lista[0]?.nome).toBe('VENDAS');
    expect(lista[0]?.nomeDoAgente).toBe('DESKTOP-9XQ');
    expect((await de_novo.batimento()).statusCode).toBe(200);
  });

  it('máquina cadastrada antes desta regra (sem o nome do agente guardado) compara com o nome que ela tem', async () => {
    await instalar('PC-ANTIGO');
    await owner.pool.query('update maquinas set nome_do_agente = null where cliente_id = $1', [
      cliente.id,
    ]);
    await instalar('PC-ANTIGO');
    expect(await doCliente()).toHaveLength(1);
    await instalar('PC-OUTRO-NOME');
    expect(await doCliente()).toHaveLength(2);
  });

  it('guarda o nome informado pelo computador, limpo, na máquina nova', async () => {
    await instalar('  PC\u0007-LIMPO  ');
    const [m] = await doCliente();
    expect(m?.nome).toBe('PC-LIMPO');
    expect(m?.nomeDoAgente).toBe('PC-LIMPO');
  });

  it('o limite do código continua valendo para os clones', async () => {
    const curto = await gerarCodigoImplantacao(t.app, gestor, cliente.id, { limite: 1 });
    const a = new AgenteFalso(t.app);
    expect((await a.implantar(curto, 'PC-1')).statusCode).toBe(201);
    const b = new AgenteFalso(t.app);
    const r = await b.implantar(curto, 'PC-2');
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(await doCliente()).toHaveLength(1);
  });

  it('a impressão repetida em OUTRO cliente nunca reaproveita a máquina daquele cliente', async () => {
    await instalar('PC-A');
    const outro = await criarCliente('Hospital B');
    const codigoB = await gerarCodigoImplantacao(t.app, gestor, outro.id, { limite: 5 });
    const a = new AgenteFalso(t.app);
    const r = await a.implantar(codigoB, 'PC-A');
    expect(r.statusCode).toBe(201);
    const deB = await owner.db.select().from(maquinas).where(eq(maquinas.clienteId, outro.id));
    expect(deB).toHaveLength(1);
    expect(await doCliente()).toHaveLength(1);
  });
});

void ORIGEM;
