// Test data for the customer portal (Playwright). Runs right after apps/api/test/e2e/preparar.ts,
// through the owner connection of the test helpers (bypasses RLS, like the other fixtures).
// Adds to the seeded customer ('cliente'): one ticket per visible status, a technician,
// an internal comment (must never reach the portal) and a public one. Also a second customer
// user with no tickets, for the empty home screen.
//
// Run from apps/api so tsx resolves the workspace packages with the development condition:
//   pnpm --filter @glpi/api exec tsx --conditions=development <this file> <credenciais.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { numeroExibido } from '@glpi/shared';
import {
  auditoria,
  chamadoComentarios,
  chamadoEventos,
  maquinaPessoas,
  unidades,
  usuarios,
} from '../../api/src/db/schema.js';
import { armazenamentoTeste } from '../../api/test/helpers/armazenamento.js';
import {
  criarChamado,
  criarCliente,
  criarMaquina,
  criarSetor,
  criarUsuario,
  encerrarConexoes,
  owner,
} from '../../api/test/helpers/db.js';
import type { DadosPasso10 } from './dados-passo-10.js';
import type { DadosPasso11 } from './dados-passo-11.js';
import type { DadosAgente } from './dados-agente.js';
import type { DadosLotes } from './dados-lotes.js';
import type { DadosPc } from './dados-pc.js';
import type { DadosPessoas } from './dados-pessoas.js';
import {
  ANYDESK_PASSO_13,
  IP_PASSO_13,
  NOTA_INTERNA_PASSO_13,
  SEGREDO_CHAMADO_COLEGA,
  SEGREDO_CHAMADO_COPIA,
  type DadosPasso13,
} from './dados-passo-13.js';
import { criarUsuarioComSenha } from '../../api/test/helpers/app.js';
import { maquinaPronta } from '../../api/test/helpers/lote.js';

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

// ---------- Step 10: my machines, my company, my team and WhatsApp ----------
// One company per project name (celular, desktop), like step 9. Two units: "Matriz" (released to
// the customers below) and "Filial Secreta" (released to nobody). Two machines: FIN-01 in the
// Matriz, with fake secrets that must never reach the customer, and FILIAL-01 in the hidden unit.
// Users: a manager, a common user, a throwaway user (the team deactivation test uses it, so the
// other tests keep their users) and a technician with the company in the portfolio.
const SENHA_PASSO_10 = cliente.senhaHash;
const dadosPasso10: Record<string, DadosPasso10> = {};

for (const projeto of ['celular', 'desktop']) {
  const empresa = await criarCliente(`Empresa Passo 10 ${projeto} (fictícia)`);
  const base = { id: empresa.id, unidadeId: empresa.unidadeId };
  const [filial] = await owner.db
    .insert(unidades)
    .values({ clienteId: empresa.id, nome: 'Filial Secreta' })
    .returning();
  if (!filial) throw new Error('hidden unit not created');

  const setorFinanceiro = await criarSetor(base, 'Financeiro');
  const fin01 = await criarMaquina(base, {
    nome: 'FIN-01',
    setorId: setorFinanceiro.id,
    anydeskId: '555666777',
    ipInterno: '10.20.30.40',
    serial: 'SERIAL-SECRETO-QQ1',
    patrimonio: 'PATRIM-SECRETO-909',
    usuarioAtual: 'Ana Souza da Silva',
  });
  const filial01 = await criarMaquina(
    { id: empresa.id, unidadeId: filial.id },
    { nome: 'FILIAL-01' },
  );

  const matriz = [{ clienteId: empresa.id, unidadeId: empresa.unidadeId }];
  const gestor = await criarUsuario({
    perfis: ['cliente'],
    email: `gestor-p10-${projeto}@e2e.local`,
    clientes: [empresa.id],
    gestorCliente: true,
    unidades: matriz,
    senhaHash: SENHA_PASSO_10,
  });
  const comum = await criarUsuario({
    perfis: ['cliente'],
    email: `comum-p10-${projeto}@e2e.local`,
    clientes: [empresa.id],
    unidades: matriz,
    senhaHash: SENHA_PASSO_10,
  });
  const descartavel = await criarUsuario({
    perfis: ['cliente'],
    email: `descartavel-p10-${projeto}@e2e.local`,
    clientes: [empresa.id],
    unidades: matriz,
    senhaHash: SENHA_PASSO_10,
  });
  // Team users always have MFA: the helper creates the secret, the spec signs in with a code.
  const tecnico10 = await criarUsuarioComSenha({
    perfis: ['tecnico'],
    email: `tecnico-p10-${projeto}@e2e.local`,
    carteira: [empresa.id],
  });
  for (const [u, nome] of [
    [gestor, 'Rafael Gomes'],
    [comum, 'Marina Ferreira'],
    [descartavel, 'Paulo Descartável'],
    [tecnico10, 'Diego Tavares'],
  ] as const) {
    await owner.pool.query(`update usuarios set nome = $2 where id = $1`, [u.id, nome]);
  }

  // Tickets: one of the common user on FIN-01, and one waiting for the customer (the
  // customer answers it in the browser, then the team's queue shows the badge).
  const chamadoFin = await criarChamado(base, {
    maquinaId: fin01.id,
    solicitanteId: comum.id,
    titulo: `Impressora do financeiro parada [${projeto}]`,
    descricao: 'A impressora do financeiro não imprime desde ontem. Chamado do passo 10.',
    urgenciaDeclarada: 'alta',
    responsavelId: tecnico10.id,
  });
  const respondeu = await criarChamado(base, {
    maquinaId: fin01.id,
    solicitanteId: comum.id,
    titulo: `Cliente respondeu [${projeto}]`,
    descricao: 'Chamado do passo 10: o cliente responde à equipe.',
    urgenciaDeclarada: 'media',
    responsavelId: tecnico10.id,
  });
  await owner.pool.query(`update chamados set status = 'aguardando_cliente' where id = $1`, [
    respondeu.id,
  ]);

  dadosPasso10[projeto] = {
    empresa: `Empresa Passo 10 ${projeto} (fictícia)`,
    gestorEmail: gestor.email,
    comumEmail: comum.email,
    descartavelEmail: descartavel.email,
    tecnicoEmail: tecnico10.email,
    tecnicoSegredo: tecnico10.segredo ?? '',
    maquinaId: fin01.id,
    filialMaquinaId: filial01.id,
    chamadoId: chamadoFin.id,
    chamadoRespondeuId: respondeu.id,
  };
}

// ---------- Step 11: notices to the customer (bell and e-mail) ----------
// Per project name (celular, desktop): company A has three unread notices and company B, another
// customer, has one. Notices are made the way the system makes them: the status moves through the
// owner connection, and the database writes the notices (trigger chamado_avisar_cliente). A public
// team reply is a row in chamado_comentarios plus a 'comentario' event; an internal note is the
// same with interno = true, and it must add no notice.
async function comentarPasso11(
  chamado: { id: string; clienteId: string },
  autorId: string,
  texto: string,
  interno: boolean,
): Promise<void> {
  const [novo] = await owner.db
    .insert(chamadoComentarios)
    .values({ chamadoId: chamado.id, clienteId: chamado.clienteId, autorId, texto, interno })
    .returning({ id: chamadoComentarios.id });
  if (!novo) throw new Error('comment not created');
  await owner.db.insert(chamadoEventos).values({
    chamadoId: chamado.id,
    clienteId: chamado.clienteId,
    tipo: 'comentario',
    autorId,
    dados: { comentario_id: novo.id, interno },
  });
}

const dadosPasso11: Record<string, DadosPasso11> = {};
for (const projeto of ['celular', 'desktop']) {
  const empresaA = await criarCliente(`Empresa Passo 11 A ${projeto} (fictícia)`);
  const empresaB = await criarCliente(`Empresa Passo 11 B ${projeto} (fictícia)`);
  const userA = await criarUsuario({
    perfis: ['cliente'],
    email: `avisos-a-${projeto}@e2e.local`,
    clientes: [empresaA.id],
    unidades: [{ clienteId: empresaA.id, unidadeId: empresaA.unidadeId }],
    senhaHash: cliente.senhaHash,
  });
  const userB = await criarUsuario({
    perfis: ['cliente'],
    email: `avisos-b-${projeto}@e2e.local`,
    clientes: [empresaB.id],
    unidades: [{ clienteId: empresaB.id, unidadeId: empresaB.unidadeId }],
    senhaHash: cliente.senhaHash,
  });
  const tecnico11 = await criarUsuario({
    perfis: ['tecnico'],
    email: `tecnico-avisos-${projeto}@e2e.local`,
    senhaHash: cliente.senhaHash,
  });
  await owner.pool.query(`update usuarios set nome = 'Lucas Martins' where id = $1`, [
    tecnico11.id,
  ]);

  const tituloStatus = `Impressora do financeiro [${projeto}]`;
  const tituloComentario = `Teclado da recepção [${projeto}]`;
  const chamadoStatus = await criarChamado(
    { id: empresaA.id, unidadeId: empresaA.unidadeId },
    {
      solicitanteId: userA.id,
      titulo: tituloStatus,
      descricao: 'Chamado do passo 11: avisos com mudança de status.',
      urgenciaDeclarada: 'alta',
      responsavelId: tecnico11.id,
    },
  );
  const chamadoComentario = await criarChamado(
    { id: empresaA.id, unidadeId: empresaA.unidadeId },
    {
      solicitanteId: userA.id,
      titulo: tituloComentario,
      descricao: 'Chamado do passo 11: aviso de resposta da equipe.',
      urgenciaDeclarada: 'media',
      responsavelId: tecnico11.id,
    },
  );
  const chamadoB = await criarChamado(
    { id: empresaB.id, unidadeId: empresaB.unidadeId },
    {
      solicitanteId: userB.id,
      titulo: `Computador do caixa [${projeto}]`,
      descricao: 'Chamado do passo 11 da outra empresa.',
      urgenciaDeclarada: 'baixa',
      responsavelId: tecnico11.id,
    },
  );

  // Notices for company A: em atendimento and aguardando peça (2), plus the public reply (1).
  // The internal note in between adds none.
  await owner.pool.query(`update chamados set status = 'em_atendimento' where id = $1`, [
    chamadoStatus.id,
  ]);
  await comentarPasso11(chamadoStatus, tecnico11.id, 'Nota interna do passo 11.', true);
  await owner.pool.query(`update chamados set status = 'aguardando_peca' where id = $1`, [
    chamadoStatus.id,
  ]);
  await comentarPasso11(
    chamadoComentario,
    tecnico11.id,
    'Recebemos o seu chamado e vamos responder em breve.',
    false,
  );
  // One notice for company B.
  await owner.pool.query(`update chamados set status = 'em_atendimento' where id = $1`, [
    chamadoB.id,
  ]);

  dadosPasso11[projeto] = {
    empresaA: empresaA.razaoSocial,
    emailA: userA.email,
    empresaB: empresaB.razaoSocial,
    emailB: userB.email,
    chamadoStatusId: chamadoStatus.id,
    chamadoComentarioId: chamadoComentario.id,
    chamadoBId: chamadoB.id,
    numerosA: {
      status: numeroExibido(empresaA.codigoCliente, chamadoStatus.numero),
      comentario: numeroExibido(empresaA.codigoCliente, chamadoComentario.numero),
    },
    titulosA: { status: tituloStatus, comentario: tituloComentario },
  };
}

// ---------- Step 13: LGPD requests and the "Acessos" panel ----------
// Per project name (celular, desktop): a company with a customer manager and four people (one per
// request test, and a plain colleague), plus a user of another company. The requests themselves are
// NOT seeded: the specs make them through the portal, as a customer does. The audit rows are
// inserted directly: kinds the "Acessos" panel shows (with the fake IP), and rows it must hide.
const administrador = todos.find((u) => u.email === c.usuarios.admin?.email);
const tecnicoEquipe = todos.find((u) => u.email === c.usuarios.tecnico?.email);
if (!administrador || !tecnicoEquipe) throw new Error('seeded admin/technician not found');

const dadosPasso13: Record<string, DadosPasso13> = {};
for (const projeto of ['celular', 'desktop']) {
  const empresa = await criarCliente(`Empresa Passo 13 ${projeto} (fictícia)`);
  const outra = await criarCliente(`Outra Empresa Passo 13 ${projeto} (fictícia)`);
  const base = { id: empresa.id, unidadeId: empresa.unidadeId };
  const matriz = [{ clienteId: empresa.id, unidadeId: empresa.unidadeId }];

  /** A customer of the company with a full name (the portal shows names, the tests check them). */
  const pessoa = async (
    nome: string,
    email: string,
    gestor = false,
    clienteId = empresa.id,
    unidadesDaPessoa = matriz,
  ) => {
    const u = await criarUsuario({
      perfis: ['cliente'],
      email,
      clientes: [clienteId],
      unidades: unidadesDaPessoa,
      senhaHash: cliente.senhaHash,
      ...(gestor ? { gestorCliente: true } : {}),
    });
    await owner.pool.query(`update usuarios set nome = $2 where id = $1`, [u.id, nome]);
    return u;
  };

  const gestor13 = await pessoa('Helena Ribeiro Matos', `gestor-p13-${projeto}@e2e.local`, true);
  const copia13 = await pessoa('Bruno Cardoso Lima', `copia-p13-${projeto}@e2e.local`);
  const exclusao13 = await pessoa('Julia Monteiro Prado', `exclusao-p13-${projeto}@e2e.local`);
  const recusa13 = await pessoa('Tiago Nogueira Reis', `recusa-p13-${projeto}@e2e.local`);
  const colega13 = await pessoa('Renata Alves Pimenta', `colega-p13-${projeto}@e2e.local`);
  const outra13 = await pessoa(
    'Vitor Outro Cliente',
    `outra-p13-${projeto}@e2e.local`,
    false,
    outra.id,
    [{ clienteId: outra.id, unidadeId: outra.unidadeId }],
  );

  // The copy person's machine: its AnyDesk id and IP are secrets a copy must never contain.
  const maquinaCopia = await criarMaquina(base, {
    nome: `PC-COPIA-P13-${projeto}`,
    anydeskId: ANYDESK_PASSO_13,
    ipInterno: '10.13.13.13',
    usuarioAtual: 'bruno.copia',
  });
  const tituloChamadoCopia = `Computador lento [${projeto}] ${SEGREDO_CHAMADO_COPIA}`;
  const chamadoCopia = await criarChamado(base, {
    maquinaId: maquinaCopia.id,
    solicitanteId: copia13.id,
    titulo: tituloChamadoCopia,
    descricao: 'Chamado da pessoa que pede a cópia dos dados (passo 13).',
    urgenciaDeclarada: 'media',
    contatoRetorno: '(11) 90000-1313',
  });
  await criarChamado(base, {
    solicitanteId: copia13.id,
    titulo: `Impressora sem tinta [${projeto}] ${SEGREDO_CHAMADO_COPIA}`,
    descricao: 'Segundo chamado da pessoa da cópia (passo 13).',
    urgenciaDeclarada: 'baixa',
  });
  // The team's internal note is never in a copy; the person's own public comment is.
  await owner.db.insert(chamadoComentarios).values([
    {
      chamadoId: chamadoCopia.id,
      clienteId: empresa.id,
      autorId: tecnicoEquipe.id,
      texto: NOTA_INTERNA_PASSO_13,
      interno: true,
    },
    {
      chamadoId: chamadoCopia.id,
      clienteId: empresa.id,
      autorId: copia13.id,
      texto: 'Comentário público escrito pela pessoa da cópia.',
      interno: false,
    },
  ]);

  // The colleague's ticket: its secret must stay out of every other person's copy.
  await criarChamado(base, {
    solicitanteId: colega13.id,
    titulo: `Teclado com defeito [${projeto}] ${SEGREDO_CHAMADO_COLEGA}`,
    descricao: 'Chamado do colega (passo 13).',
    urgenciaDeclarada: 'baixa',
  });

  // Audit rows. The manager's people act with the fake IP; the panel shows the sentences only.
  const agora = Date.now();
  const linhaAuditoria = (
    usuarioId: string,
    acao: typeof auditoria.$inferInsert.acao,
    clienteId: string,
    minutosAtras: number,
    extra: { entidade?: string; entidadeId?: string; ip?: string | null } = {},
  ) => ({
    usuarioId,
    acao,
    clienteId,
    entidade: extra.entidade ?? null,
    entidadeId: extra.entidadeId ?? null,
    ip: extra.ip === undefined ? IP_PASSO_13 : extra.ip,
    ocorridoEm: new Date(agora - minutosAtras * 60_000),
  });
  await owner.db.insert(auditoria).values([
    linhaAuditoria(gestor13.id, 'login_sucesso', empresa.id, 50),
    linhaAuditoria(copia13.id, 'login_sucesso', empresa.id, 40),
    linhaAuditoria(copia13.id, 'chamado_aberto', empresa.id, 35, {
      entidade: 'chamados',
      entidadeId: chamadoCopia.id,
    }),
    linhaAuditoria(colega13.id, 'login_sucesso', empresa.id, 30),
    linhaAuditoria(colega13.id, 'anexo_baixado', empresa.id, 25, { entidade: 'anexos' }),
    // The colleague asked for a deletion: not shown in the panel (a request, not an access).
    linhaAuditoria(colega13.id, 'solicitacao_lgpd_criada', empresa.id, 20, {
      entidade: 'solicitacoes_lgpd',
    }),
    // Team action: the admin deactivates a customer of the company. The panel must hide it.
    linhaAuditoria(administrador.id, 'usuario_desativado', empresa.id, 15, {
      entidade: 'usuarios',
      entidadeId: recusa13.id,
      ip: null,
    }),
    // The other company: its user logged in and opened a ticket. Never shown to this company.
    linhaAuditoria(outra13.id, 'login_sucesso', outra.id, 10),
    linhaAuditoria(outra13.id, 'chamado_aberto', outra.id, 5, { entidade: 'chamados' }),
  ]);

  // The 'Abrir chamado' conflict test (portal-abrir.spec.ts): its own company, person and machine
  // (the form preselects it). The shared customer's twenty-tickets-an-hour limit is not used by it.
  const empresaAbertura = await criarCliente(`Empresa Abertura 409 ${projeto} (fictícia)`);
  const abertura409 = await pessoa(
    'Ana Abre Chamado',
    `abertura-409-${projeto}@e2e.local`,
    false,
    empresaAbertura.id,
    [{ clienteId: empresaAbertura.id, unidadeId: empresaAbertura.unidadeId }],
  );
  await criarMaquina(
    { id: empresaAbertura.id, unidadeId: empresaAbertura.unidadeId },
    { nome: `PC-409-${projeto}` },
  );

  // Criterion 19 in the browser: a person who already opened 20 tickets in the last hour (rows
  // inserted by the owner, which the customer trigger does not count against; the trigger counts the
  // rows, so the 21st attempt of this person is refused).
  const empresaLimite = await criarCliente(`Empresa Limite 20 ${projeto} (fictícia)`);
  const baseLimite = { id: empresaLimite.id, unidadeId: empresaLimite.unidadeId };
  const limite20 = await pessoa(
    'Lia Limite Vinte',
    `limite-20-${projeto}@e2e.local`,
    false,
    empresaLimite.id,
    [{ clienteId: empresaLimite.id, unidadeId: empresaLimite.unidadeId }],
  );
  for (let n = 1; n <= 20; n++) {
    await criarChamado(baseLimite, {
      solicitanteId: limite20.id,
      titulo: `Chamado ${n} da última hora [${projeto}]`,
      descricao: 'Chamado criado para chegar ao limite de 20 por hora.',
      urgenciaDeclarada: 'baixa',
    });
  }

  dadosPasso13[projeto] = {
    empresa: empresa.razaoSocial,
    gestor: { nome: 'Helena Ribeiro Matos', email: gestor13.email },
    copia: { nome: 'Bruno Cardoso Lima', email: copia13.email },
    exclusao: { nome: 'Julia Monteiro Prado', email: exclusao13.email },
    recusa: { nome: 'Tiago Nogueira Reis', email: recusa13.email },
    colega: { nome: 'Renata Alves Pimenta', email: colega13.email },
    outra: { nome: 'Vitor Outro Cliente', email: outra13.email },
    outraEmpresa: outra.razaoSocial,
    tituloChamadoCopia,
    abertura409: { nome: 'Ana Abre Chamado', email: abertura409.email },
    limite20: { nome: 'Lia Limite Vinte', email: limite20.email },
  };
}

// The portal of a computer (docs/acesso-pelo-pc.md): a company with two computers in the same unit. The first has two names listed and a
// ticket opened by the team; the second has a ticket of its own. The spec opens the shortcut of the first one.
const dadosPc: Record<string, DadosPc> = {};
for (const projeto of ['celular', 'desktop']) {
  const empresa = await criarCliente(`Empresa PC ${projeto} (fictícia)`);
  const alvo = { id: empresa.id, unidadeId: empresa.unidadeId };
  const maquina = await criarMaquina(alvo, { nome: `PC-PORTAL-${projeto}` });
  const vizinha = await criarMaquina(alvo, { nome: `PC-VIZINHO-${projeto}` });
  const painel = await criarMaquina(alvo, { nome: `PC-PAINEL-${projeto}` });
  await owner.db.insert(maquinaPessoas).values([
    {
      clienteId: empresa.id,
      maquinaId: maquina.id,
      nome: 'Maria Souza',
      setor: 'Recepção',
      informadoPor: 'equipe',
    },
    { clienteId: empresa.id, maquinaId: maquina.id, nome: 'João Lima', informadoPor: 'instalador' },
  ]);
  const descricaoSecreta = `Descricao-que-so-a-equipe-conhece-${projeto}`;
  await criarChamado(alvo, {
    titulo: `Chamado da equipe ${projeto}`,
    descricao: descricaoSecreta,
    maquinaId: maquina.id,
    solicitanteNome: 'Alguém da loja',
  });
  await criarChamado(alvo, {
    titulo: `Chamado do vizinho ${projeto}`,
    descricao: 'texto do vizinho',
    maquinaId: vizinha.id,
  });
  dadosPc[projeto] = {
    empresa: empresa.razaoSocial,
    maquinaId: maquina.id,
    maquinaNome: maquina.nome,
    vizinhaNome: vizinha.nome,
    maquinaPainelId: painel.id,
    maquinaPainelNome: painel.nome,
    tituloDaEquipe: `Chamado da equipe ${projeto}`,
    tituloDaVizinha: `Chamado do vizinho ${projeto}`,
    descricaoSecreta,
  };
}

// Stage 5, step 1: a company with one machine for the collection agent's screens (one per project
// name). The machine has typed values the agent will overwrite; the customer sees only Online/Offline.
const dadosAgente: Record<string, DadosAgente> = {};
for (const projeto of ['celular', 'desktop']) {
  const empresa = await criarCliente(`Empresa Agente ${projeto} (fictícia)`);
  const maquina = await criarMaquina(
    { id: empresa.id, unidadeId: empresa.unidadeId },
    { nome: `AGENTE-${projeto}`, usuarioAtual: 'usuario-digitado-a-mao', serial: null },
  );
  const maquinaPasso3 = await criarMaquina(
    { id: empresa.id, unidadeId: empresa.unidadeId },
    { nome: `AGENTE3-${projeto}`, serial: null },
  );
  const pessoaAgente = await criarUsuario({
    perfis: ['cliente'],
    email: `cliente-agente-${projeto}@e2e.local`,
    clientes: [empresa.id],
    unidades: [{ clienteId: empresa.id, unidadeId: empresa.unidadeId }],
    senhaHash: cliente.senhaHash,
  });
  dadosAgente[projeto] = {
    empresa: empresa.razaoSocial,
    maquinaId: maquina.id,
    maquinaNome: maquina.nome,
    maquinaPasso3Id: maquinaPasso3.id,
    maquinaPasso3Nome: maquinaPasso3.nome,
    clienteEmail: pessoaAgente.email,
  };
}

// Stage 5, step 9: a company with two computers and one customer account, to link a name to the account in the team screen and see
// "Seu computador" and the warning in the portal (pessoas-da-maquina.spec.ts), one company per project name.
const dadosPessoas: Record<string, DadosPessoas> = {};
for (const projeto of ['celular', 'desktop']) {
  const empresa = await criarCliente(`Empresa Pessoas ${projeto} (fictícia)`);
  const minha = await criarMaquina(
    { id: empresa.id, unidadeId: empresa.unidadeId },
    { nome: `PESSOA-A-${projeto}` },
  );
  const outra = await criarMaquina(
    { id: empresa.id, unidadeId: empresa.unidadeId },
    { nome: `PESSOA-B-${projeto}` },
  );
  const conta = await criarUsuario({
    perfis: ['cliente'],
    email: `cliente-pessoas-${projeto}@e2e.local`,
    clientes: [empresa.id],
    unidades: [{ clienteId: empresa.id, unidadeId: empresa.unidadeId }],
    senhaHash: cliente.senhaHash,
  });
  dadosPessoas[projeto] = {
    empresa: empresa.razaoSocial,
    maquinaMinhaId: minha.id,
    maquinaMinhaNome: minha.nome,
    maquinaOutraId: outra.id,
    maquinaOutraNome: outra.nome,
    clienteEmail: conta.email,
  };
}

// Front 4 (2026-12-04): a company with three machines ready for a batch of tweaks, one per project name (lote-de-ajustes.spec.ts). The
// heartbeat is set a day ahead so the machines stay "online" (the 15 minute rule) however long the suite takes; there is no real agent.
const dadosLotes: Record<string, DadosLotes> = {};
for (const projeto of ['celular', 'desktop']) {
  const empresa = await criarCliente(`Empresa Lotes ${projeto} (fictícia)`);
  const nomes: string[] = [];
  for (const n of [1, 2, 3]) {
    const m = await maquinaPronta(empresa, {});
    await owner.pool.query(`update maquinas set nome = $2, ultimo_contato_em = now() + interval '1 day' where id = $1`, [
      m.id,
      `LOTE${n}-${projeto}`,
    ]);
    nomes.push(`LOTE${n}-${projeto}`);
  }
  dadosLotes[projeto] = { empresa: empresa.razaoSocial, maquinas: nomes };
}

// Stage 5, step 6: two published versions of the agent for the administrator's screen (agente-versoes.spec.ts). They are global (no
// customer), stored the way the publishing tool stores them; the signature text here is a placeholder: the screen never reads it.
for (const [versao, tamanho] of [
  ['0.6.0', 4_200_000],
  ['0.7.0', 4_300_000],
] as const) {
  const sha = (versao === '0.6.0' ? 'a' : 'b').repeat(64);
  const { rows } = await owner.pool.query<{ id: string }>(
    `insert into agente_versoes (plataforma, versao, manifesto, assinatura, tamanho, sha256, emitido_em, publicado_por)
     values ('windows-amd64', $1, 'manifesto-de-teste', 'assinatura-de-teste', $2, $3, now(), 'e2e@seed') returning id`,
    [versao, tamanho, sha],
  );
  await owner.pool.query(`insert into agente_arquivos (versao_id, conteudo) values ($1, $2)`, [
    rows[0]?.id,
    Buffer.from('x'),
  ]);
}

// The step 9 customer's e-mail and ticket ids, for the specs and for the screenshots. The step
// 10 and 11 data go next to them.
writeFileSync(
  caminho,
  JSON.stringify(
    {
      ...c,
      portalAcoes: { email: usuarioAcoes.email, chamados: ids },
      portalEmpresa: dadosPasso10,
      portalAvisos: dadosPasso11,
      portalLgpd: dadosPasso13,
      portalAgente: dadosAgente,
      portalPessoas: dadosPessoas,
      portalPc: dadosPc,
      portalLotes: dadosLotes,
    },
    null,
    2,
  ),
);

await encerrarConexoes();
