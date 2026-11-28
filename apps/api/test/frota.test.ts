// Fleet summary (docs/superpowers/plans/2026-11-28-painel-frota.md, task 2): GET /api/frota/resumo. The numbers come from a small fleet known by
// hand, in two customers; only the permission ver_relatorios (admin and manager) reads it.
import type { ResumoDaFrota } from '@glpi/shared';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { agentes } from '../src/db/schema.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

const MIN = 60_000;
const DIA = 24 * 60 * MIN;
const antes = (ms: number) => new Date(Date.now() - ms);

let gestor: Cookies;
beforeEach(async () => {
  await limparBanco();
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

type Cliente = Awaited<ReturnType<typeof criarCliente>>;

async function maquinaComAgente(
  c: Cliente,
  nome: string,
  opcoes: { contato: Date | null; versao: string; revogado?: boolean; ativo?: boolean; pendente?: boolean },
) {
  const m = await criarMaquina(c, {
    nome,
    statusAgente: 'com_agente',
    ultimoContatoEm: opcoes.contato,
    ativo: opcoes.ativo ?? true,
    pendenteAprovacao: opcoes.pendente ?? false,
  });
  await owner.db.insert(agentes).values({
    maquinaId: m.id,
    clienteId: c.id,
    tokenHash: randomBytes(32).toString('hex'),
    impressaoHash: randomBytes(32).toString('hex'),
    versao: opcoes.versao,
    revogadoEm: opcoes.revogado ? new Date() : null,
    motivoRevogacao: opcoes.revogado ? 'substituido' : null,
  });
  return m;
}

async function resumo(cookies: Cookies = gestor): Promise<ResumoDaFrota> {
  const r = await get(t.app, '/api/frota/resumo', cookies);
  expect(r.statusCode, r.body).toBe(200);
  return r.json<ResumoDaFrota>();
}

describe('GET /api/frota/resumo', () => {
  it('o gestor vê as máquinas de todos os clientes, com os números certos', async () => {
    const alfa = await criarCliente('Alfa');
    const beta = await criarCliente('Beta');
    await maquinaComAgente(alfa, 'A1', { contato: antes(5 * MIN), versao: '0.28.3' });
    await maquinaComAgente(alfa, 'A2', { contato: antes(2 * DIA), versao: '0.28.3' });
    await maquinaComAgente(alfa, 'A3', { contato: null, versao: '0.16.1' });
    await maquinaComAgente(beta, 'B1', { contato: antes(8 * DIA), versao: '0.16.1' });
    await criarMaquina(beta, { nome: 'B2' }); // no agent
    const r = await resumo();
    expect(r.totais).toEqual({ maquinas: 5, semAgente: 1, comAgente: 4, online: 1, offline: 3, nuncaFalaram: 1 });
    expect(r.porVersao.map((v) => [v.versao, v.maquinas, v.online])).toEqual([
      ['0.28.3', 2, 1],
      ['0.16.1', 2, 0],
    ]);
    expect(r.porCliente.map((c) => [c.clienteNome, c.maquinas, c.offlineMais1Dia, c.offlineMais7Dias])).toEqual([
      ['Alfa', 3, 1, 0],
      ['Beta', 2, 1, 1],
    ]);
    expect(r.semContato.map((x) => [x.nome, x.situacao])).toEqual([
      ['B1', 'parou_de_falar'],
      ['A2', 'parou_de_falar'],
      ['A3', 'nunca_falou'],
    ]);
  });

  it('máquina desativada e máquina aguardando aprovação não entram na conta', async () => {
    const c = await criarCliente('Alfa');
    await maquinaComAgente(c, 'ATIVA', { contato: antes(MIN), versao: '0.28.3' });
    await maquinaComAgente(c, 'DESATIVADA', { contato: antes(MIN), versao: '0.28.3', ativo: false });
    await maquinaComAgente(c, 'PENDENTE', { contato: antes(MIN), versao: '0.28.3', pendente: true });
    const r = await resumo();
    expect(r.totais.maquinas).toBe(1);
    expect(r.totais.online).toBe(1);
  });

  it('agente revogado não dá versão: a máquina aparece com versão desconhecida', async () => {
    const c = await criarCliente('Alfa');
    await maquinaComAgente(c, 'SEM-AGENTE-ATIVO', { contato: antes(MIN), versao: '0.28.3', revogado: true });
    const r = await resumo();
    expect(r.porVersao).toEqual([{ versao: 'desconhecida', maquinas: 1, online: 1, percentual: 100 }]);
  });

  it('banco vazio: tudo zerado, sem erro', async () => {
    const r = await resumo();
    expect(r.totais).toEqual({ maquinas: 0, semAgente: 0, comAgente: 0, online: 0, offline: 0, nuncaFalaram: 0 });
    expect(r.porCliente).toEqual([]);
  });

  it('técnico e usuário do portal não leem (403), e sem login é 401', async () => {
    const c = await criarCliente('Alfa');
    await maquinaComAgente(c, 'A1', { contato: antes(MIN), versao: '0.28.3' });
    const { cookies: tecnico } = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] });
    expect((await get(t.app, '/api/frota/resumo', tecnico)).statusCode).toBe(403);
    const { cookies: portal } = await usuarioLogado(t.app, { perfis: ['cliente'], tipo: 'cliente', clientes: [c.id] });
    // The portal never sees the staff area: 403 or 404, the same as the other staff routes.
    expect([403, 404]).toContain((await get(t.app, '/api/frota/resumo', portal)).statusCode);
    expect((await get(t.app, '/api/frota/resumo')).statusCode).toBe(401);
  });
});
