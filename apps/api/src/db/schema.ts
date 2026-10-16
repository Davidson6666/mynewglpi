// Database schema. Table and column names follow docs/glossario.md (Portuguese, snake_case).
// RLS policies, grants and SQL helper functions live in the custom migration drizzle/*_seguranca.sql.
import {
  ACOES_AUDITORIA,
  STATUS_AGENTE,
  TIPOS_CONTRATO,
  TIPOS_EVENTO_MAQUINA,
  TIPOS_USUARIO,
} from '@glpi/shared';
import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  inet,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
  type PgColumn,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const ts = (nome: string) => timestamp(nome, { withTimezone: true });
const agora = (nome: string) => ts(nome).notNull().defaultNow();

export const tipoUsuario = pgEnum('tipo_usuario', TIPOS_USUARIO);
export const acaoAuditoria = pgEnum('acao_auditoria', ACOES_AUDITORIA);
export const tipoContrato = pgEnum('tipo_contrato', TIPOS_CONTRATO);
export const statusAgente = pgEnum('status_agente', STATUS_AGENTE);
export const tipoEventoMaquina = pgEnum('tipo_evento_maquina', TIPOS_EVENTO_MAQUINA);

/** Trigram index for ILIKE '%term%' searches (pg_trgm, created in drizzle/0002_extensoes.sql). */
const trigrama = (nome: string, coluna: PgColumn) =>
  index(nome).using('gin', sql`${coluna} gin_trgm_ops` as SQL);

// ---------- Cadastros ----------

export const clientes = pgTable(
  'clientes',
  {
    id: id(),
    // Defined by the store; the key used by the import spreadsheets.
    codigoCliente: text('codigo_cliente').notNull().unique(),
    razaoSocial: text('razao_social').notNull(),
    nomeFantasia: text('nome_fantasia'),
    cnpj: varchar('cnpj', { length: 14 }).unique(),
    endereco: text('endereco'),
    observacoesInternas: text('observacoes_internas'),
    ativo: boolean('ativo').notNull().default(true),
  },
  (t) => [
    check('clientes_codigo_formato', sql`${t.codigoCliente} ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'`),
    check('clientes_cnpj_formato', sql`${t.cnpj} ~ '^[0-9]{14}$'`),
    trigrama('clientes_razao_social_trgm', t.razaoSocial),
    trigrama('clientes_nome_fantasia_trgm', t.nomeFantasia),
    trigrama('clientes_codigo_trgm', t.codigoCliente),
  ],
);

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
    ativo: boolean('ativo').notNull().default(true),
  },
  (t) => [
    // Lets dependent tables guarantee the unit belongs to the same customer.
    unique('unidades_id_cliente_unico').on(t.id, t.clienteId),
    index('unidades_cliente_idx').on(t.clienteId),
  ],
);

export const setores = pgTable(
  'setores',
  {
    id: id(),
    clienteId: uuid('cliente_id').notNull(),
    unidadeId: uuid('unidade_id').notNull(),
    nome: text('nome').notNull(),
    ativo: boolean('ativo').notNull().default(true),
  },
  (t) => [
    foreignKey({
      name: 'setores_unidade_fk',
      columns: [t.unidadeId, t.clienteId],
      foreignColumns: [unidades.id, unidades.clienteId],
    }),
    // Lets maquinas guarantee the sector is in the same unit and customer.
    unique('setores_id_unidade_cliente_unico').on(t.id, t.unidadeId, t.clienteId),
    index('setores_unidade_idx').on(t.unidadeId),
  ],
);

export const contratos = pgTable(
  'contratos',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    tipo: tipoContrato('tipo').notNull(),
    horasIncluidas: numeric('horas_incluidas', { precision: 7, scale: 2 }),
    inicio: date('inicio').notNull(),
    fim: date('fim'),
    ativo: boolean('ativo').notNull().default(true),
  },
  (t) => [
    check('contratos_periodo', sql`${t.fim} is null or ${t.fim} >= ${t.inicio}`),
    check('contratos_horas', sql`${t.horasIncluidas} is null or ${t.horasIncluidas} >= 0`),
    index('contratos_cliente_idx').on(t.clienteId),
  ],
);

export const maquinas = pgTable(
  'maquinas',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    unidadeId: uuid('unidade_id').notNull(),
    setorId: uuid('setor_id'),
    nome: text('nome').notNull(),
    patrimonio: text('patrimonio'),
    serial: text('serial'),
    usuarioAtual: text('usuario_atual'),
    sistemaOperacional: text('sistema_operacional'),
    ipInterno: text('ip_interno'),
    // Restricted: never shown to customer users nor written to audit records or logs.
    anydeskId: text('anydesk_id'),
    statusAgente: statusAgente('status_agente').notNull().default('sem_agente'),
    ultimoContatoEm: ts('ultimo_contato_em'),
    garantiaAte: date('garantia_ate'),
    notaFiscal: text('nota_fiscal'),
    ativo: boolean('ativo').notNull().default(true),
  },
  (t) => [
    foreignKey({
      name: 'maquinas_unidade_fk',
      columns: [t.unidadeId, t.clienteId],
      foreignColumns: [unidades.id, unidades.clienteId],
    }),
    foreignKey({
      name: 'maquinas_setor_fk',
      columns: [t.setorId, t.unidadeId, t.clienteId],
      foreignColumns: [setores.id, setores.unidadeId, setores.clienteId],
    }),
    unique('maquinas_id_cliente_unico').on(t.id, t.clienteId),
    unique('maquinas_patrimonio_cliente_unico').on(t.clienteId, t.patrimonio),
    unique('maquinas_serial_cliente_unico').on(t.clienteId, t.serial),
    index('maquinas_cliente_idx').on(t.clienteId),
    index('maquinas_unidade_idx').on(t.unidadeId),
    trigrama('maquinas_nome_trgm', t.nome),
    trigrama('maquinas_usuario_atual_trgm', t.usuarioAtual),
    trigrama('maquinas_serial_trgm', t.serial),
    trigrama('maquinas_patrimonio_trgm', t.patrimonio),
    trigrama('maquinas_ip_trgm', t.ipInterno),
    trigrama('maquinas_anydesk_trgm', t.anydeskId),
  ],
);

export const tags = pgTable(
  'tags',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    nome: text('nome').notNull(),
    ativo: boolean('ativo').notNull().default(true),
  },
  (t) => [
    unique('tags_id_cliente_unico').on(t.id, t.clienteId),
    uniqueIndex('tags_nome_cliente_unico').on(t.clienteId, sql`lower(${t.nome})`),
  ],
);

export const maquinaTags = pgTable(
  'maquina_tags',
  {
    maquinaId: uuid('maquina_id').notNull(),
    tagId: uuid('tag_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.maquinaId, t.tagId] }),
    foreignKey({
      name: 'maquina_tags_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'maquina_tags_tag_fk',
      columns: [t.tagId, t.clienteId],
      foreignColumns: [tags.id, tags.clienteId],
    }),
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

// ---------- Histórico de máquina (insert only; written by database triggers) ----------

export const eventosMaquina = pgTable(
  'eventos_maquina',
  {
    id: id(),
    maquinaId: uuid('maquina_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    // Null when there is no user context (owner maintenance, the stage 5 agent).
    autorId: uuid('autor_id').references(() => usuarios.id),
    tipo: tipoEventoMaquina('tipo').notNull(),
    dadosAnteriores: jsonb('dados_anteriores'),
    dadosNovos: jsonb('dados_novos'),
    ocorridoEm: agora('ocorrido_em'),
  },
  (t) => [
    foreignKey({
      name: 'eventos_maquina_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    index('eventos_maquina_maquina_idx').on(t.maquinaId, t.ocorridoEm),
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
