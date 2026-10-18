// Test data for the customer portal (Playwright). Runs right after apps/api/test/e2e/preparar.ts,
// through the owner connection of the test helpers (bypasses RLS, like the other fixtures).
// Adds to the seeded customer ('cliente'): one ticket per visible status, a technician,
// an internal comment (must never reach the portal) and a public one. Also a second customer
// user with no tickets, for the empty home screen.
//
// Run from apps/api so tsx resolves the workspace packages with the development condition:
//   pnpm --filter @glpi/api exec tsx --conditions=development <this file> <credenciais.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { chamadoComentarios, unidades, usuarios } from '../../api/src/db/schema.js';
import { armazenamentoTeste } from '../../api/test/helpers/armazenamento.js';
import {
  criarChamado,
  criarCliente,
  criarMaquina,
  criarUsuario,
  encerrarConexoes,
  owner,
} from '../../api/test/helpers/db.js';

const caminho = process.argv[2];
if (!caminho) throw new Error('Usage: seed-portal.ts <credenciais.json>');

// Attachments of the e2e run go to the test bucket (playwright.config.ts sets S3_BUCKET to it).
await armazenamentoTeste().garantirBucket();

interface Credenciais {
  clienteId: string;
  maquinaId: string;
  usuarios: Record<string, { email: string }>;
}
const c = JSON.parse(readFileSync(caminho, 'utf8')) as Credenciais;

const todos = await owner.db.select().from(usuarios);
const cliente = todos.find((u) => u.email === c.usuarios.cliente?.email);
if (!cliente) throw new Error('seeded customer user not found');

const todasUnidades = await owner.db.select().from(unidades);
const unidade = todasUnidades.find((u) => u.clienteId === c.clienteId);
if (!unidade) throw new Error('seeded unit not found');

const dia = 24 * 3_600_000;
const base = { id: c.clienteId, unidadeId: unidade.id };
const doCliente = { maquinaId: c.maquinaId, solicitanteId: cliente.id };

// Technician with the full name on purpose: the portal must show only "Carlos".
const [tecnico] = await owner.db
  .insert(usuarios)
  .values({
    nome: 'Carlos Eduardo Silva',
    email: 'carlos.silva@e2e.local',
    senhaHash: cliente.senhaHash,
    tipo: 'equipe',
    ativo: true,
    mfaAtivo: false,
    mfaSegredo: null,
  })
  .returning();
if (!tecnico) throw new Error('technician not created');

// Tickets are born `aberto` (database rule); the other statuses are reached through valid
// transitions, and the triggers write the timeline events.
const aberto = await criarChamado(base, {
  ...doCliente,
  titulo: 'Impressora da recepção não imprime',
  descricao: 'A impressora parou de imprimir desde ontem. Já reiniciei, sem resultado.',
  urgenciaDeclarada: 'alta',
  responsavelId: tecnico.id,
});
const aguardando = await criarChamado(base, {
  ...doCliente,
  titulo: 'Computador sem acesso à rede',
  descricao: 'O computador da sala 2 não conecta na internet.',
  urgenciaDeclarada: 'critica',
  responsavelId: tecnico.id,
});
const resolvido = await criarChamado(base, {
  ...doCliente,
  titulo: 'Sistema de ponto com data errada',
  descricao: 'O relógio do sistema de ponto mostra outra data.',
  urgenciaDeclarada: 'baixa',
  responsavelId: tecnico.id,
});
const fechado = await criarChamado(base, {
  ...doCliente,
  titulo: 'Troca de toner',
  descricao: 'Toner da impressora do financeiro acabou.',
  urgenciaDeclarada: 'media',
  responsavelId: tecnico.id,
});

await owner.pool.query(`update chamados set status = 'aguardando_cliente' where id = $1`, [
  aguardando.id,
]);
await owner.pool.query(
  `update chamados set status = 'resolvido', resolvido_em = now(),
     prazo_confirmacao = $2, resumo_solucao = $3 where id = $1`,
  [
    resolvido.id,
    new Date(Date.now() + 3 * dia),
    'Ajustamos a data do computador e sincronizamos o relógio.',
  ],
);
await owner.pool.query(
  `update chamados set status = 'resolvido', resolvido_em = now(), resumo_solucao = $2
     where id = $1`,
  [fechado.id, 'Toner substituído.'],
);
await owner.pool.query(`update chamados set status = 'fechado', fechado_em = now() where id = $1`, [
  fechado.id,
]);

// The internal comment must never appear in the portal; the public one must.
await owner.db.insert(chamadoComentarios).values([
  {
    chamadoId: aberto.id,
    clienteId: c.clienteId,
    autorId: tecnico.id,
    texto: 'SEGREDO-INTERNO-E2E',
    interno: true,
  },
  {
    chamadoId: aberto.id,
    clienteId: c.clienteId,
    autorId: tecnico.id,
    texto: 'Recebemos seu chamado e vamos verificar a impressora ainda hoje.',
    interno: false,
  },
]);

// A second customer user of the same company, with no tickets: the empty home screen.
await criarUsuario({
  perfis: ['cliente'],
  email: 'cliente-vazio@e2e.local',
  clientes: [c.clienteId],
  unidades: [{ clienteId: c.clienteId, unidadeId: unidade.id }],
  senhaHash: cliente.senhaHash,
});

// ---------- Step 9: comments, confirmation and "O problema continua" ----------
// Its own customer, unit, machine and tickets. There is one set per project name (celular,
// desktop), so each spec uses only the tickets of its own project and never depends on the
// order in which the other project changed a ticket. Each ticket is written to the credentials
// file, which the specs read by id.
const clinica = await criarCliente('Clínica Passo 9 (fictícia)');
await owner.pool.query(`update clientes set codigo_cliente = 'CLIN-P9' where id = $1`, [
  clinica.id,
]);
const maquinaClinica = await criarMaquina(clinica, { nome: 'SALA-P9-01' });
const usuarioAcoes = await criarUsuario({
  perfis: ['cliente'],
  email: 'acoes@e2e.local',
  clientes: [clinica.id],
  unidades: [{ clienteId: clinica.id, unidadeId: clinica.unidadeId }],
  senhaHash: cliente.senhaHash,
});

const doClinica = { id: clinica.id, unidadeId: clinica.unidadeId };
const daClinica = {
  maquinaId: maquinaClinica.id,
  solicitanteId: usuarioAcoes.id,
  // Carlos Eduardo Silva, the same technician of the seed above.
  responsavelId: tecnico.id,
};

/** A new ticket of the step 9 customer, born `aberto` as the database requires. */
async function novoChamadoPasso9(titulo: string, urgencia: 'alta' | 'media' | 'baixa') {
  return criarChamado(doClinica, {
    ...daClinica,
    titulo,
    descricao: 'Chamado de teste do passo 9: comentários, confirmação e reabertura.',
    urgenciaDeclarada: urgencia,
  });
}

/** aberto -> em_atendimento -> resolvido, with a 3-business-day window to confirm. */
async function resolverPasso9(id: string): Promise<void> {
  await owner.pool.query(`update chamados set status = 'em_atendimento' where id = $1`, [id]);
  await owner.pool.query(
    `update chamados set status = 'resolvido', resolvido_em = now(),
       prazo_confirmacao = $2, resumo_solucao = $3 where id = $1`,
    [
      id,
      new Date(Date.now() + 3 * dia),
      'Reinstalamos o driver da impressora e testamos a impressão.',
    ],
  );
}

/** resolvido -> fechado, with the closing date `diasAtras` in the past. */
async function fecharPasso9(id: string, diasAtras: number): Promise<void> {
  await owner.pool.query(`update chamados set status = 'fechado', fechado_em = $2 where id = $1`, [
    id,
    new Date(Date.now() - diasAtras * dia),
  ]);
}

const ids: Record<string, Record<string, string>> = {};
for (const projeto of ['celular', 'desktop']) {
  const titulo = (nome: string) => `${nome} [${projeto}]`;

  // (a) em atendimento: comments.
  const comentar = await novoChamadoPasso9(titulo('Comentários'), 'media');
  await owner.pool.query(`update chamados set status = 'em_atendimento' where id = $1`, [
    comentar.id,
  ]);

  // (b) resolved: confirm the solution.
  const confirmar = await novoChamadoPasso9(titulo('Confirmar'), 'baixa');
  await resolverPasso9(confirmar.id);

  // (c) resolved: "O problema continua" (same technician, back to em_atendimento).
  const reabrirResolvido = await novoChamadoPasso9(titulo('Reabrir resolvido'), 'alta');
  await resolverPasso9(reabrirResolvido.id);

  // (d) resolved: the days-left sentence and the dialog layout.
  const prazo = await novoChamadoPasso9(titulo('Prazo'), 'media');
  await resolverPasso9(prazo.id);

  // (e) closed 10 days ago: "O problema continua" creates a new linked ticket.
  const fechadoAntigo = await novoChamadoPasso9(titulo('Reabrir fechado antigo'), 'media');
  await resolverPasso9(fechadoAntigo.id);
  await fecharPasso9(fechadoAntigo.id, 10);

  // (f) closed 2 days ago: "O problema continua" reopens the same ticket.
  const fechadoRecente = await novoChamadoPasso9(titulo('Reabrir fechado recente'), 'baixa');
  await resolverPasso9(fechadoRecente.id);
  await fecharPasso9(fechadoRecente.id, 2);

  ids[projeto] = {
    comentar: comentar.id,
    confirmar: confirmar.id,
    reabrirResolvido: reabrirResolvido.id,
    prazo: prazo.id,
    fechadoAntigo: fechadoAntigo.id,
    fechadoRecente: fechadoRecente.id,
  };
}

// The step 9 customer's e-mail and ticket ids, for the specs and for the screenshots.
writeFileSync(
  caminho,
  JSON.stringify({ ...c, portalAcoes: { email: usuarioAcoes.email, chamados: ids } }, null, 2),
);

await encerrarConexoes();
