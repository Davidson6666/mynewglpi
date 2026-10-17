// MANDATORY isolation tests for the stage 3 API.
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, chamadoComentarios, chamados, sessoesRemotas } from '../src/db/schema.js';
import { criarAppTeste, get, usuarioLogado } from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  criarMaquina,
  criarUsuario,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

let app: FastifyInstance;
type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let chA: typeof chamados.$inferSelect;
let chB: typeof chamados.$inferSelect;

beforeAll(async () => {
  ({ app } = await criarAppTeste());
});
afterAll(async () => {
  await app.close();
  await encerrarConexoes();
});
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  chA = await criarChamado(a, { titulo: 'Impressora do hospital' });
  const mb = await criarMaquina(b, { anydeskId: '999888777' });
  chB = await criarChamado(b, { titulo: 'Impressora da advocacia', maquinaId: mb.id });
  const outroTecnico = await criarUsuario({ perfis: ['tecnico'], carteira: [b.id] });
  await owner.db.insert(sessoesRemotas).values({
    chamadoId: chB.id,
    maquinaId: mb.id,
    tecnicoId: outroTecnico.id,
    clienteId: b.id,
    modo: 'com_confirmacao',
  });
});

describe('technician outside the portfolio (criterion 1, API)', () => {
  it('does not see the ticket by id, in the queue or in the search', async () => {
    const { cookies, usuario } = await usuarioLogado(app, {
      perfis: ['tecnico'],
      carteira: [a.id],
    });
    const r = await get(app, `/api/chamados/${chB.id}`, cookies);
    expect(r.statusCode).toBe(404);
    expect(r.body).not.toContain('advocacia');

    const fila = await get(app, '/api/chamados', cookies);
    expect(fila.json().map((c: { id: string }) => c.id)).toEqual([chA.id]);

    for (const q of ['Impressora', `${b.codigoCliente}-${chB.numero}`]) {
      const busca = await get(app, `/api/busca?q=${q}`, cookies);
      expect(busca.json().chamados.map((c: { id: string }) => c.id)).not.toContain(chB.id);
    }

    // The denied attempt on an existing ticket is audited, without revealing it to the caller.
    const [negado] = await owner.db
      .select()
      .from(auditoria)
      .where(and(eq(auditoria.acao, 'acesso_negado'), eq(auditoria.usuarioId, usuario.id)));
    expect(negado?.detalhes).toEqual({ recurso: 'chamados', recurso_id: chB.id });
  });

  it('an unknown id is not audited as denied access', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico'], carteira: [a.id] });
    await get(app, '/api/chamados/00000000-0000-4000-8000-000000000000', cookies);
    expect(
      await owner.db.select().from(auditoria).where(eq(auditoria.acao, 'acesso_negado')),
    ).toEqual([]);
  });
});

describe('remote sessions visibility (criterion 15, API)', () => {
  it('a technician of the portfolio who did not handle the ticket sees no sessions', async () => {
    const { cookies } = await usuarioLogado(app, { perfis: ['tecnico'], carteira: [b.id] });
    expect((await get(app, `/api/chamados/${chB.id}`, cookies)).json().sessoes).toEqual([]);
  });

  it("gestor sees them, and reading another technician's sessions is audited", async () => {
    const { cookies, usuario } = await usuarioLogado(app, { perfis: ['gestor'] });
    expect((await get(app, `/api/chamados/${chB.id}`, cookies)).json().sessoes).toHaveLength(1);
    const [lido] = await owner.db
      .select()
      .from(auditoria)
      .where(
        and(eq(auditoria.acao, 'dado_sensivel_visualizado'), eq(auditoria.usuarioId, usuario.id)),
      );
    expect(lido?.detalhes).toEqual({ campo: 'sessoes_remotas', chamado_id: chB.id });
  });
});

describe('customer API (criterion 18)', () => {
  it('never returns internal comments nor the interno field', async () => {
    const tec = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    await owner.db.insert(chamadoComentarios).values([
      {
        chamadoId: chA.id,
        clienteId: a.id,
        autorId: tec.id,
        texto: 'Senha do roteador anotada',
        interno: true,
      },
      {
        chamadoId: chA.id,
        clienteId: a.id,
        autorId: tec.id,
        texto: 'Estamos verificando',
        interno: false,
      },
    ]);
    const { cookies } = await usuarioLogado(app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
      // Stage 4: only the customer manager sees tickets opened by others.
      gestorCliente: true,
    });
    // Step 7: customers read tickets through the portal API; /api/chamados is the team's.
    expect((await get(app, `/api/chamados/${chA.id}`, cookies)).statusCode).toBe(404);
    expect((await get(app, '/api/chamados', cookies)).statusCode).toBe(404);
    const r = await get(app, `/api/portal/chamados/${chA.id}`, cookies);
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain('Senha do roteador');
    expect(r.json().comentarios).toHaveLength(1);
    expect(r.json().comentarios[0]).not.toHaveProperty('interno');
    for (const campo of ['eventos', 'sessoes', 'visitas', 'pausas', 'responsavel', 'status']) {
      expect(r.json()).not.toHaveProperty(campo);
    }
    expect((await get(app, `/api/portal/chamados/${chB.id}`, cookies)).statusCode).toBe(404);
  });
});
