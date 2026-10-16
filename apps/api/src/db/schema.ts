// Database schema. Table and column names follow docs/glossario.md (Portuguese, snake_case).
// RLS policies, grants and SQL helper functions live in the custom migration drizzle/*_seguranca.sql.
import { ACOES_AUDITORIA, TIPOS_USUARIO } from '@glpi/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  inet,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const ts = (nome: string) => timestamp(nome, { withTimezone: true });
const agora = (nome: string) => ts(nome).notNull().defaultNow();

export const tipoUsuario = pgEnum('tipo_usuario', TIPOS_USUARIO);
export const acaoAuditoria = pgEnum('acao_auditoria', ACOES_AUDITORIA);

// ---------- Cadastros (only the columns needed now; screens come in stage 2) ----------

export const clientes = pgTable('clientes', {
  id: id(),
  razaoSocial: text('razao_social').notNull(),
  nomeFantasia: text('nome_fantasia'),
  cnpj: varchar('cnpj', { length: 14 }).unique(),
  endereco: text('endereco'),
  // FK to contratos is added in stage 2, when the table exists.
  contratoId: uuid('contrato_id'),
  observacoesInternas: text('observacoes_internas'),
  ativo: boolean('ativo').notNull().default(true),
});

export const unidades = pgTable(
  'unidades',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    nome: text('nome').notNull(),
    endereco: text('endereco'),
    responsavelLocal: text('responsavel_local'),
  },
  (t) => [
    // Lets usuario_cliente_unidades guarantee the unit belongs to the same customer.
    unique('unidades_id_cliente_unico').on(t.id, t.clienteId),
    index('unidades_cliente_idx').on(t.clienteId),
  ],
);

// ---------- Usuários e acesso ----------

export const usuarios = pgTable(
  'usuarios',
  {
    id: id(),
    nome: text('nome').notNull(),
    email: text('email').notNull().unique(),
    senhaHash: text('senha_hash').notNull(),
    tipo: tipoUsuario('tipo').notNull(),
    ativo: boolean('ativo').notNull().default(true),
    mfaAtivo: boolean('mfa_ativo').notNull().default(false),
    // AES-256-GCM ciphertext, never the plain TOTP secret.
    mfaSegredo: text('mfa_segredo'),
    ultimoLoginEm: ts('ultimo_login_em'),
    criadoEm: agora('criado_em'),
  },
  (t) => [check('usuarios_email_minusculo', sql`${t.email} = lower(${t.email})`)],
);

export const perfis = pgTable('perfis', {
  id: id(),
  codigo: text('codigo').notNull().unique(),
  nome: text('nome').notNull(),
});

export const permissoes = pgTable('permissoes', {
  id: id(),
  codigo: text('codigo').notNull().unique(),
});

export const perfilPermissoes = pgTable(
  'perfil_permissoes',
  {
    perfilId: uuid('perfil_id')
      .notNull()
      .references(() => perfis.id, { onDelete: 'cascade' }),
    permissaoId: uuid('permissao_id')
      .notNull()
      .references(() => permissoes.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.perfilId, t.permissaoId] })],
);

export const usuarioPerfis = pgTable(
  'usuario_perfis',
  {
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    perfilId: uuid('perfil_id')
      .notNull()
      .references(() => perfis.id),
  },
  (t) => [primaryKey({ columns: [t.usuarioId, t.perfilId] })],
);

export const usuarioPermissoes = pgTable(
  'usuario_permissoes',
  {
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    permissaoId: uuid('permissao_id')
      .notNull()
      .references(() => permissoes.id),
    concedida: boolean('concedida').notNull(),
  },
  (t) => [primaryKey({ columns: [t.usuarioId, t.permissaoId] })],
);

export const usuarioCarteira = pgTable(
  'usuario_carteira',
  {
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
  },
  (t) => [primaryKey({ columns: [t.usuarioId, t.clienteId] })],
);

export const usuarioCliente = pgTable(
  'usuario_cliente',
  {
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    eGestorDoCliente: boolean('e_gestor_do_cliente').notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.usuarioId, t.clienteId] }),
    index('usuario_cliente_cliente_idx').on(t.clienteId),
  ],
);

// Explicit list of units a customer user may see. Populated from stage 2.
export const usuarioClienteUnidades = pgTable(
  'usuario_cliente_unidades',
  {
    usuarioId: uuid('usuario_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    unidadeId: uuid('unidade_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.usuarioId, t.unidadeId] }),
    foreignKey({
      name: 'usuario_cliente_unidades_vinculo_fk',
      columns: [t.usuarioId, t.clienteId],
      foreignColumns: [usuarioCliente.usuarioId, usuarioCliente.clienteId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'usuario_cliente_unidades_unidade_fk',
      columns: [t.unidadeId, t.clienteId],
      foreignColumns: [unidades.id, unidades.clienteId],
    }),
  ],
);

export const convites = pgTable(
  'convites',
  {
    id: id(),
    email: text('email').notNull(),
    // Null for team invitations.
    clienteId: uuid('cliente_id').references(() => clientes.id),
    perfilId: uuid('perfil_id')
      .notNull()
      .references(() => perfis.id),
    criadoPorId: uuid('criado_por_id')
      .notNull()
      .references(() => usuarios.id),
    tokenHash: text('token_hash').notNull().unique(),
    criadoEm: agora('criado_em'),
    expiraEm: ts('expira_em').notNull(),
    usadoEm: ts('usado_em'),
  },
  (t) => [check('convites_email_minusculo', sql`${t.email} = lower(${t.email})`)],
);

export const sessoesLogin = pgTable(
  'sessoes_login',
  {
    id: id(),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    // Hash of the device cookie, used to detect a new device.
    dispositivo: text('dispositivo').notNull(),
    ip: inet('ip'),
    criadaEm: agora('criada_em'),
    ultimaAtividadeEm: agora('ultima_atividade_em'),
    expiraEm: ts('expira_em').notNull(),
    revogadaEm: ts('revogada_em'),
  },
  (t) => [index('sessoes_login_usuario_idx').on(t.usuarioId)],
);

export const redefinicoesSenha = pgTable('redefinicoes_senha', {
  id: id(),
  usuarioId: uuid('usuario_id')
    .notNull()
    .references(() => usuarios.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  criadaEm: agora('criada_em'),
  expiraEm: ts('expira_em').notNull(),
  usadoEm: ts('usado_em'),
});

// Failed login attempts only. Rows older than TENTATIVAS_LOGIN_RETENCAO_DIAS are deleted.
export const tentativasLogin = pgTable(
  'tentativas_login',
  {
    id: id(),
    email: text('email').notNull(),
    ip: inet('ip'),
    ocorridaEm: agora('ocorrida_em'),
  },
  (t) => [
    index('tentativas_login_email_idx').on(t.email, t.ocorridaEm),
    index('tentativas_login_ip_idx').on(t.ip, t.ocorridaEm),
  ],
);

// ---------- Auditoria (histórico: insert only) ----------

export const auditoria = pgTable(
  'auditoria',
  {
    id: id(),
    usuarioId: uuid('usuario_id').references(() => usuarios.id),
    acao: acaoAuditoria('acao').notNull(),
    entidade: text('entidade'),
    entidadeId: uuid('entidade_id'),
    clienteId: uuid('cliente_id').references(() => clientes.id),
    ip: inet('ip'),
    // Allowed keys are enforced by a CHECK in the security migration.
    detalhes: jsonb('detalhes'),
    ocorridoEm: agora('ocorrido_em'),
  },
  (t) => [
    index('auditoria_ocorrido_idx').on(t.ocorridoEm),
    index('auditoria_cliente_idx').on(t.clienteId),
  ],
);
