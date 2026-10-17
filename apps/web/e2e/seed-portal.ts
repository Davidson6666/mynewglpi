// Test data for the customer portal (Playwright). Runs right after apps/api/test/e2e/preparar.ts,
// through the owner connection of the test helpers (bypasses RLS, like the other fixtures).
// Adds to the seeded customer ('cliente'): one ticket per visible status, a technician,
// an internal comment (must never reach the portal) and a public one. Also a second customer
// user with no tickets, for the empty home screen.
//
// Run from apps/api so tsx resolves the workspace packages with the development condition:
//   pnpm --filter @glpi/api exec tsx --conditions=development <this file> <credenciais.json>
import { readFileSync } from 'node:fs';
import { chamadoComentarios, unidades, usuarios } from '../../api/src/db/schema.js';
import { armazenamentoTeste } from '../../api/test/helpers/armazenamento.js';
import { criarChamado, criarUsuario, encerrarConexoes, owner } from '../../api/test/helpers/db.js';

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

await encerrarConexoes();
