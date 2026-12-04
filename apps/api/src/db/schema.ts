// Database schema. Table and column names follow docs/glossario.md (Portuguese, snake_case).
// RLS policies, grants and SQL helper functions live in the custom migration drizzle/*_seguranca.sql.
import {
  ACOES_AUDITORIA,
  ACOES_REMOTAS,
  RESULTADOS_ACAO,
  STATUS_ORCAMENTO,
  CANAIS_NOTIFICACAO,
  CONTAGENS_SLA,
  MODOS_ACESSO,
  RESULTADOS_SESSAO,
  STATUS_AGENTE,
  STATUS_CHAMADO,
  STATUS_NOTIFICACAO,
  STATUS_PAUSA,
  STATUS_SOLICITACAO_LGPD,
  STATUS_VERIFICACAO_ANEXO,
  TIPOS_MIME_ANEXO,
  TIPOS_SOLICITACAO_LGPD,
  TIPOS_CONTRATO,
  TIPOS_EVENTO_CHAMADO,
  TIPOS_EVENTO_MAQUINA,
  TIPOS_FERIADO,
  TIPOS_NOTIFICACAO,
  TIPOS_USUARIO,
  URGENCIAS,
  VISIBILIDADES_ARTIGO,
  ALVOS_DO_AGENDAMENTO,
  REPETICOES,
  RESULTADOS_EXECUCAO_AGENDADA,
  OPCOES_DE_BACKUP,
} from '@glpi/shared';
import { sql, type SQL } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  customType,
  date,
  bigint,
  foreignKey,
  index,
  inet,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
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
export const modoAcesso = pgEnum('modo_acesso', MODOS_ACESSO);
export const urgencia = pgEnum('urgencia', URGENCIAS);
export const statusChamado = pgEnum('status_chamado', STATUS_CHAMADO);
export const motivoPausa = pgEnum('motivo_pausa', STATUS_PAUSA);
export const tipoEventoChamado = pgEnum('tipo_evento_chamado', TIPOS_EVENTO_CHAMADO);
export const visibilidadeArtigo = pgEnum('visibilidade_artigo', VISIBILIDADES_ARTIGO);
export const resultadoSessao = pgEnum('resultado_sessao', RESULTADOS_SESSAO);
export const canalNotificacao = pgEnum('canal_notificacao', CANAIS_NOTIFICACAO);
export const tipoNotificacao = pgEnum('tipo_notificacao', TIPOS_NOTIFICACAO);
export const statusNotificacao = pgEnum('status_notificacao', STATUS_NOTIFICACAO);
export const contagemSla = pgEnum('contagem_sla', CONTAGENS_SLA);
export const tipoFeriado = pgEnum('tipo_feriado', TIPOS_FERIADO);
export const statusVerificacaoAnexo = pgEnum('status_verificacao_anexo', STATUS_VERIFICACAO_ANEXO);
export const tipoSolicitacaoLgpd = pgEnum('tipo_solicitacao_lgpd', TIPOS_SOLICITACAO_LGPD);
export const statusSolicitacaoLgpd = pgEnum('status_solicitacao_lgpd', STATUS_SOLICITACAO_LGPD);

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
    // Stage 5, step 8: the team may send remote actions to the machines of this customer. Born OFF; only the database function
    // `cliente_acoes_remotas_definir` changes it (a trigger refuses any other writer).
    acoesRemotasAtivas: boolean('acoes_remotas_ativas').notNull().default(false),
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
    // The computer name the agent reported when it deployed (2026-11-05, migration 0045). The team may rename the machine in the system;
    // this one keeps what the computer said, so that a reinstall is matched by the computer's own name. NULL on machines older than 0045.
    nomeDoAgente: text('nome_do_agente'),
    patrimonio: text('patrimonio'),
    serial: text('serial'),
    usuarioAtual: text('usuario_atual'),
    sistemaOperacional: text('sistema_operacional'),
    ipInterno: text('ip_interno'),
    // Restricted: never shown to customer users nor written to audit records or logs.
    anydeskId: text('anydesk_id'),
    statusAgente: statusAgente('status_agente').notNull().default('sem_agente'),
    ultimoContatoEm: ts('ultimo_contato_em'),
    // Fields whose current value came from the agent (written only by the agent's functions;
    // a manual edit of a field takes it off the list). Drives the "origem" on the record.
    camposColetados: text('campos_coletados')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Stage 5, step 3: the last serial the agent collected (it never replaces a typed one) and the
    // confirmation that "the typed serial is the right one" for ONE pair of serials. Written only by
    // the agent's inventory function and by maquina_confirmar_serial (a trigger refuses the rest).
    serialColetado: text('serial_coletado'),
    serialConfirmadoDigitado: text('serial_confirmado_digitado'),
    serialConfirmadoColetado: text('serial_confirmado_coletado'),
    serialConfirmadoEm: ts('serial_confirmado_em'),
    serialConfirmadoPorId: uuid('serial_confirmado_por_id').references(() => usuarios.id),
    garantiaAte: date('garantia_ate'),
    notaFiscal: text('nota_fiscal'),
    // Operational field (stage 3): suggested mode when connecting.
    modoAcessoPadrao: modoAcesso('modo_acesso_padrao').notNull().default('com_confirmacao'),
    ativo: boolean('ativo').notNull().default(true),
    // Stage 5, step 7: a machine created by an installer waits for the team (docs/etapa-5.md, "Passo 7"). The customer never
    // sees it (the read policy of customers excludes it); only the functions of the owner change this column (a trigger refuses the rest).
    pendenteAprovacao: boolean('pendente_aprovacao').notNull().default(false),
    // The portal of this computer (docs/acesso-pelo-pc.md): when the team switched it off (and who), and when a person last opened it. The
    // application cannot write them: only pc_revogar_acesso(), pc_religar_acesso() and the use of a link do.
    acessoPcRevogadoEm: ts('acesso_pc_revogado_em'),
    acessoPcRevogadoPorId: uuid('acesso_pc_revogado_por_id').references(
      (): AnyPgColumn => usuarios.id,
    ),
    ultimoAcessoPcEm: ts('ultimo_acesso_pc_em'),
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
    check(
      'maquinas_serial_confirmado_completo',
      sql`(${t.serialConfirmadoDigitado} is null and ${t.serialConfirmadoColetado} is null and ${t.serialConfirmadoEm} is null and ${t.serialConfirmadoPorId} is null) or (${t.serialConfirmadoDigitado} is not null and ${t.serialConfirmadoColetado} is not null and ${t.serialConfirmadoEm} is not null and ${t.serialConfirmadoPorId} is not null)`,
    ),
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
    // WhatsApp consent (customer accounts only). The consent date is never erased;
    // withdrawal is recorded separately so both moments can be proven.
    consentimentoWhatsappEm: ts('consentimento_whatsapp_em'),
    consentimentoWhatsappRetiradoEm: ts('consentimento_whatsapp_retirado_em'),
    // Set only for the technical user of a COMPUTER (the portal opened by the shortcut): it has no password, cannot log in, and is
    // tied to this one machine (docs/acesso-pelo-pc.md).
    maquinaId: uuid('maquina_id').references((): AnyPgColumn => maquinas.id),
  },
  (t) => [
    uniqueIndex('usuarios_maquina_unica')
      .on(t.maquinaId)
      .where(sql`${t.maquinaId} is not null`),
    check('usuarios_maquina_so_cliente', sql`${t.maquinaId} is null or ${t.tipo} = 'cliente'`),
    check('usuarios_email_minusculo', sql`${t.email} = lower(${t.email})`),
    check(
      'usuarios_consentimento_whatsapp',
      sql`(${t.tipo} = 'cliente' or (${t.consentimentoWhatsappEm} is null and ${t.consentimentoWhatsappRetiradoEm} is null)) and (${t.consentimentoWhatsappRetiradoEm} is null or (${t.consentimentoWhatsappEm} is not null and ${t.consentimentoWhatsappRetiradoEm} >= ${t.consentimentoWhatsappEm}))`,
    ),
  ],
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
    // Customer invitations: units granted on acceptance (stage 4).
    unidadeIds: uuid('unidade_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
  },
  (t) => [
    check('convites_email_minusculo', sql`${t.email} = lower(${t.email})`),
    check(
      'convites_unidades_so_cliente',
      sql`${t.clienteId} is not null or cardinality(${t.unidadeIds}) = 0`,
    ),
  ],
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

// ---------- Agente de coleta (etapa 5) ----------
// The agent has no user: it is known by its token, and only the database functions in
// drizzle/0022_agente.sql write these tables for it (docs/etapa-5.md, D3).

// Stage 5, step 9, parts 2 and 3: who uses each computer. The installer (or the team) writes a name and a sector; the team may link a
// name to a customer account of the portal. Plain editable data, NOT a history table. A customer user reads only the rows linked to
// their own account (never the names of the other people), and a customer account of ANOTHER customer cannot be linked (trigger).
export const maquinaPessoas = pgTable(
  'maquina_pessoas',
  {
    id: id(),
    clienteId: uuid('cliente_id').notNull(),
    maquinaId: uuid('maquina_id').notNull(),
    nome: text('nome').notNull(),
    setor: text('setor'),
    // Optional e-mail of the person (typed at the installation or by the team): only prefills "Criar acesso ao portal".
    email: text('email'),
    // The portal account this name is, when the team linked it.
    usuarioId: uuid('usuario_id').references(() => usuarios.id),
    // 'instalador' (typed at the installation of the agent) or 'equipe' (typed or linked by the team).
    informadoPor: text('informado_por').notNull(),
    criadoEm: agora('criado_em'),
    ligadoPorId: uuid('ligado_por_id').references(() => usuarios.id),
    ligadoEm: ts('ligado_em'),
  },
  (t) => [
    foreignKey({
      name: 'maquina_pessoas_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    uniqueIndex('maquina_pessoas_conta_unica')
      .on(t.maquinaId, t.usuarioId)
      .where(sql`${t.usuarioId} is not null`),
    index('maquina_pessoas_maquina_idx').on(t.maquinaId),
    index('maquina_pessoas_usuario_idx').on(t.usuarioId),
    check('maquina_pessoas_nome', sql`char_length(btrim(${t.nome})) between 2 and 80`),
    check(
      'maquina_pessoas_setor',
      sql`${t.setor} is null or char_length(btrim(${t.setor})) between 1 and 60`,
    ),
    check(
      'maquina_pessoas_email',
      sql`${t.email} is null or (char_length(${t.email}) <= 120 and ${t.email} = lower(btrim(${t.email})) and ${t.email} ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$')`,
    ),
    check('maquina_pessoas_origem', sql`${t.informadoPor} in ('instalador', 'equipe')`),
    check('maquina_pessoas_ligacao', sql`(${t.usuarioId} is null) = (${t.ligadoEm} is null)`),
  ],
);

// One-time links that open the portal of a computer: the agent asks for one, the shortcut opens it, the first use swaps it for a short
// session. Only the hash of the secret is kept. No policy and no grant for the application: only the functions of migration 0038 touch it.
export const linksPc = pgTable(
  'links_pc',
  {
    id: id(),
    maquinaId: uuid('maquina_id')
      .notNull()
      .references(() => maquinas.id),
    clienteId: uuid('cliente_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    criadoEm: agora('criado_em'),
    expiraEm: ts('expira_em').notNull(),
    usadoEm: ts('usado_em'),
    // Hash of the device cookie of the browser that used the link first: only that browser may use it again while it is valid.
    dispositivoHash: text('dispositivo_hash'),
  },
  (t) => [index('links_pc_maquina_idx').on(t.maquinaId, t.criadoEm)],
);

export const agentes = pgTable(
  'agentes',
  {
    id: id(),
    maquinaId: uuid('maquina_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    // Only the hash of the token is kept. Never selected by the application (column grants).
    tokenHash: text('token_hash').notNull().unique(),
    // Hash made by the agent from stable identifiers of the machine; another one = a clone.
    impressaoHash: text('impressao_hash').notNull(),
    versao: text('versao').notNull(),
    // The platform the agent said it has at enrollment (the legacy agent is a separate build); the regular one by default.
    plataforma: text('plataforma').notNull().default('windows-amd64'),
    registradoEm: agora('registrado_em'),
    revogadoEm: ts('revogado_em'),
    motivoRevogacao: text('motivo_revogacao'),
    revogadoPorId: uuid('revogado_por_id').references(() => usuarios.id),
  },
  (t) => [
    foreignKey({
      name: 'agentes_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    // One active agent per machine.
    uniqueIndex('agentes_ativo_por_maquina')
      .on(t.maquinaId)
      .where(sql`${t.revogadoEm} is null`),
    check(
      'agentes_plataforma',
      sql`${t.plataforma} in ('windows-amd64', 'windows-legado-amd64', 'windows-legado-386')`,
    ),
    check('agentes_token_hash_formato', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check('agentes_impressao_formato', sql`${t.impressaoHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'agentes_revogacao',
      sql`(${t.revogadoEm} is null) = (${t.motivoRevogacao} is null) and (${t.motivoRevogacao} is null or ${t.motivoRevogacao} in ('equipe', 'clone', 'substituido'))`,
    ),
    index('agentes_maquina_idx').on(t.maquinaId),
  ],
);

export const codigosRegistro = pgTable(
  'codigos_registro',
  {
    id: id(),
    maquinaId: uuid('maquina_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    // Only the hash is kept; the code is shown once, on the screen, when it is generated.
    codigoHash: text('codigo_hash').notNull().unique(),
    geradoPorId: uuid('gerado_por_id')
      .notNull()
      .references(() => usuarios.id),
    criadoEm: agora('criado_em'),
    expiraEm: ts('expira_em').notNull(),
    usadoEm: ts('usado_em'),
    revogadoEm: ts('revogado_em'),
  },
  (t) => [
    foreignKey({
      name: 'codigos_registro_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    // One open code per machine: a new one replaces the previous.
    uniqueIndex('codigos_registro_aberto_por_maquina')
      .on(t.maquinaId)
      .where(sql`${t.usadoEm} is null and ${t.revogadoEm} is null`),
    check('codigos_registro_hash_formato', sql`${t.codigoHash} ~ '^[0-9a-f]{64}$'`),
    check('codigos_registro_validade', sql`${t.expiraEm} > ${t.criadoEm}`),
    index('codigos_registro_maquina_idx').on(t.maquinaId),
  ],
);

// Failed enrollments by address, to limit guessing. Cleaned by the enrollment function itself.
export const tentativasRegistro = pgTable(
  'tentativas_registro',
  {
    id: id(),
    ip: inet('ip').notNull(),
    ocorridaEm: agora('ocorrida_em'),
  },
  (t) => [index('tentativas_registro_ip_idx').on(t.ip, t.ocorridaEm)],
);

// History (insert only): what the agent reported, newest last. An identical content is not stored
// again (dados_hash); the machine's last contact says it is alive.
export const inventarioSnapshot = pgTable(
  'inventario_snapshot',
  {
    id: id(),
    maquinaId: uuid('maquina_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    agenteId: uuid('agente_id')
      .notNull()
      .references(() => agentes.id),
    chaveEnvio: uuid('chave_envio').notNull(),
    dados: jsonb('dados').notNull(),
    dadosHash: text('dados_hash').notNull(),
    coletadoEm: ts('coletado_em').notNull(),
    recebidoEm: agora('recebido_em'),
  },
  (t) => [
    foreignKey({
      name: 'inventario_snapshot_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    unique('inventario_snapshot_chave_unica').on(t.agenteId, t.chaveEnvio),
    check('inventario_snapshot_tamanho', sql`octet_length(${t.dados}::text) <= 524288`),
    check('inventario_snapshot_objeto', sql`jsonb_typeof(${t.dados}) = 'object'`),
    index('inventario_snapshot_maquina_idx').on(t.maquinaId, t.coletadoEm),
  ],
);

// ---------- Self-update of the agent (stage 5, step 6; docs/etapa-5.md, D7) ----------
// Global tables (no customer): the versions of the agent program, which one is the stable one, and the file itself. The signing
// key is NOT in the system: the manifest arrives already signed, and the agent verifies it. The application role can only read
// the list of versions (administrators); the file and every write go through the functions of drizzle/0025_atualizacao_agente.sql.

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

export const agenteVersoes = pgTable(
  'agente_versoes',
  {
    id: id(),
    plataforma: text('plataforma').notNull(),
    versao: text('versao').notNull(),
    // The signed text and its signature, stored exactly as published (the agent verifies them byte for byte).
    manifesto: text('manifesto').notNull(),
    assinatura: text('assinatura').notNull(),
    tamanho: integer('tamanho').notNull(),
    sha256: text('sha256').notNull(),
    emitidoEm: ts('emitido_em').notNull(),
    publicadoEm: agora('publicado_em'),
    // Free text from the publishing tool (who ran it, from which computer): for the team to know, not for any check.
    publicadoPor: text('publicado_por').notNull(),
  },
  (t) => [
    unique('agente_versoes_unica').on(t.plataforma, t.versao),
    check(
      'agente_versoes_plataforma',
      sql`${t.plataforma} in ('windows-amd64', 'windows-legado-amd64', 'windows-legado-386')`,
    ),
    check(
      'agente_versoes_formato',
      sql`${t.versao} ~ '^(0|[1-9][0-9]{0,3})[.](0|[1-9][0-9]{0,3})[.](0|[1-9][0-9]{0,3})$'`,
    ),
    check('agente_versoes_sha256', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check('agente_versoes_tamanho', sql`${t.tamanho} between 1 and 67108864`),
  ],
);

export const agenteArquivos = pgTable(
  'agente_arquivos',
  {
    versaoId: uuid('versao_id')
      .primaryKey()
      .references(() => agenteVersoes.id),
    conteudo: bytea('conteudo').notNull(),
  },
  (t) => [
    check('agente_arquivos_tamanho', sql`octet_length(${t.conteudo}) between 1 and 67108864`),
  ],
);

// One row per platform: the version offered to the agents (null = paused: nothing is offered).
export const agenteDistribuicao = pgTable(
  'agente_distribuicao',
  {
    plataforma: text('plataforma').primaryKey(),
    versaoEstavelId: uuid('versao_estavel_id').references(() => agenteVersoes.id),
    alteradoEm: agora('alterado_em'),
    alteradoPorId: uuid('alterado_por_id').references(() => usuarios.id),
    motivo: text('motivo'),
    // The stable offer paused by itself (the stable version is kept). Cleared when the administrator chooses the version again.
    pausaAutomaticaEm: ts('pausa_automatica_em'),
  },
  (t) => [
    check(
      'agente_distribuicao_plataforma',
      sql`${t.plataforma} in ('windows-amd64', 'windows-legado-amd64', 'windows-legado-386')`,
    ),
  ],
);

// Pilot release (2026-12-03, migration 0071): a published version offered only to chosen customers and machines. State objects changed
// only by database functions (every change audited); the application role only reads them.
export const agentePilotos = pgTable(
  'agente_pilotos',
  {
    id: id(),
    plataforma: text('plataforma').notNull(),
    versaoId: uuid('versao_id')
      .notNull()
      .references(() => agenteVersoes.id),
    estado: text('estado').notNull().default('ativo'),
    motivo: text('motivo'),
    // Only updates made after this moment count for the automatic pause (creation or the last resume).
    medirDesde: agora('medir_desde'),
    criadoPorId: uuid('criado_por_id').references(() => usuarios.id),
    criadoEm: agora('criado_em'),
    encerradoEm: ts('encerrado_em'),
  },
  (t) => [
    uniqueIndex('agente_pilotos_vivo_por_plataforma')
      .on(t.plataforma)
      .where(sql`${t.estado} in ('ativo', 'pausado')`),
    check('agente_pilotos_estado', sql`${t.estado} in ('ativo', 'pausado', 'encerrado', 'promovido')`),
  ],
);

// A target is a whole customer (maquinaId null: also the machines it gets later) or one machine of that customer.
export const agentePilotoAlvos = pgTable(
  'agente_piloto_alvos',
  {
    id: id(),
    pilotoId: uuid('piloto_id')
      .notNull()
      .references(() => agentePilotos.id),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    maquinaId: uuid('maquina_id'),
  },
  (t) => [
    foreignKey({
      name: 'agente_piloto_alvos_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    uniqueIndex('agente_piloto_alvos_cliente')
      .on(t.pilotoId, t.clienteId)
      .where(sql`${t.maquinaId} is null`),
    uniqueIndex('agente_piloto_alvos_maquina')
      .on(t.pilotoId, t.maquinaId)
      .where(sql`${t.maquinaId} is not null`),
  ],
);

// History (insert only): how each update attempt of a machine ended. Reason is a code, never a path or a system text.
export const agenteAtualizacoes = pgTable(
  'agente_atualizacoes',
  {
    id: id(),
    agenteId: uuid('agente_id')
      .notNull()
      .references(() => agentes.id),
    maquinaId: uuid('maquina_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    versaoOrigem: text('versao_origem').notNull(),
    versaoAlvo: text('versao_alvo').notNull(),
    resultado: text('resultado').notNull(),
    motivo: text('motivo').notNull(),
    ocorridaEm: agora('ocorrida_em'),
  },
  (t) => [
    foreignKey({
      name: 'agente_atualizacoes_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    check(
      'agente_atualizacoes_resultado',
      sql`${t.resultado} in ('aplicada', 'recusada', 'revertida')`,
    ),
    index('agente_atualizacoes_maquina_idx').on(t.maquinaId, t.ocorridaEm),
  ],
);

// ---------- Deployment by customer code (stage 5, step 7) ----------
// The secret code that lets an installer create a machine in a customer (in a unit), with an expiry and a limit of machines. Only the
// hash is kept; the code is shown once. Written only by the functions of drizzle/0026_implantacao_agente.sql.
export const codigosImplantacao = pgTable(
  'codigos_implantacao',
  {
    id: id(),
    clienteId: uuid('cliente_id').notNull(),
    unidadeId: uuid('unidade_id').notNull(),
    codigoHash: text('codigo_hash').notNull().unique(),
    geradoPorId: uuid('gerado_por_id')
      .notNull()
      .references(() => usuarios.id),
    criadoEm: agora('criado_em'),
    expiraEm: ts('expira_em').notNull(),
    limite: integer('limite').notNull(),
    usadas: integer('usadas').notNull().default(0),
    revogadoEm: ts('revogado_em'),
  },
  (t) => [
    foreignKey({
      name: 'codigos_implantacao_unidade_fk',
      columns: [t.unidadeId, t.clienteId],
      foreignColumns: [unidades.id, unidades.clienteId],
    }),
    check('codigos_implantacao_hash_formato', sql`${t.codigoHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'codigos_implantacao_limite',
      sql`${t.limite} between 1 and 200 and ${t.usadas} between 0 and ${t.limite}`,
    ),
    check('codigos_implantacao_validade', sql`${t.expiraEm} > ${t.criadoEm}`),
    index('codigos_implantacao_cliente_idx').on(t.clienteId),
  ],
);

// ---------- Remote actions (stage 5, step 8) ----------
// A work queue, not a history: a row is asked for by the team (function `acao_remota_pedir`), handed to the agent once and closed
// with its result. The application role cannot write it directly. What happened is also kept, insert only, in the machine history
// (`acao_remota_pedida`, `acao_remota_concluida`) and in the audit.

// ---------- The wallpaper pictures (2026-11-06, migration 0056; docs/superpowers/specs/2026-11-06-papel-de-parede-design.md) ----------
// One row per picture of a customer. The application role cannot write the table (papel_de_parede_guardar does) and cannot read `conteudo`:
// only agente_acao_imagem hands it to the agent that has an open action of its own machine.
export const papeisDeParede = pgTable(
  'papeis_de_parede',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    sha256: text('sha256').notNull(),
    tipo: text('tipo').notNull(),
    tamanho: integer('tamanho').notNull(),
    conteudo: bytea('conteudo').notNull(),
    criadoPorId: uuid('criado_por_id').references(() => usuarios.id),
    criadoEm: agora('criado_em'),
  },
  (t) => [
    unique('papeis_de_parede_id_cliente_unico').on(t.id, t.clienteId),
    unique('papeis_de_parede_imagem_unica').on(t.clienteId, t.sha256),
    check('papeis_de_parede_sha256', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check('papeis_de_parede_tipo', sql`${t.tipo} in ('image/jpeg', 'image/png')`),
    check(
      'papeis_de_parede_tamanho',
      sql`${t.tamanho} between 1 and 5242880 and octet_length(${t.conteudo}) = ${t.tamanho}`,
    ),
  ],
);

export const acoesRemotas = pgTable(
  'acoes_remotas',
  {
    id: id(),
    clienteId: uuid('cliente_id').notNull(),
    maquinaId: uuid('maquina_id').notNull(),
    acao: text('acao', { enum: ACOES_REMOTAS }).notNull(),
    prazoSegundos: integer('prazo_segundos'),
    pedidaPorId: uuid('pedida_por_id')
      .notNull()
      .references(() => usuarios.id),
    pedidaEm: agora('pedida_em'),
    expiraEm: ts('expira_em').notNull(),
    entregueEm: ts('entregue_em'),
    concluidaEm: ts('concluida_em'),
    resultado: text('resultado', { enum: RESULTADOS_ACAO }),
    codigoResultado: text('codigo_resultado'),
    numeros: jsonb('numeros'),
    // Only renomear_computador (2026-10-30, migration 0044): the new Windows name and the two options of the technician.
    nomeNovo: text('nome_novo'),
    reiniciarDepois: boolean('reiniciar_depois').notNull().default(false),
    atualizarNomeSistema: boolean('atualizar_nome_sistema').notNull().default(false),
    // The service or the program of the actions that take a target (2026-11-05, migration 0049).
    alvo: text('alvo'),
    // The titles of the updates found by the update search (2026-11-06, migration 0052); only that action carries them.
    detalhes: jsonb('detalhes').$type<string[]>(),
    // Only papel_de_parede_aplicar (2026-11-06, migration 0056): the picture (of the same customer as the machine) and how it fills the screen.
    imagemId: uuid('imagem_id'),
    estilo: text('estilo'),
    // The batch of tweaks this action belongs to (migration 0072); null for an action asked one by one.
    loteId: uuid('lote_id'),
  },
  (t) => [
    foreignKey({
      name: 'acoes_remotas_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    foreignKey({
      name: 'acoes_remotas_imagem_fk',
      columns: [t.imagemId, t.clienteId],
      foreignColumns: [papeisDeParede.id, papeisDeParede.clienteId],
    }),
    check(
      'acoes_remotas_papel',
      sql`(${t.acao} = 'papel_de_parede_aplicar' and ${t.imagemId} is not null and ${t.estilo} in ('preencher', 'ajustar', 'esticar', 'lado_a_lado', 'centralizar')) or (${t.acao} <> 'papel_de_parede_aplicar' and ${t.imagemId} is null and ${t.estilo} is null)`,
    ),
    check(
      'acoes_remotas_prazo',
      sql`${t.prazoSegundos} is null or ${t.prazoSegundos} = 0 or ${t.prazoSegundos} between 60 and 1800`,
    ),
    check(
      'acoes_remotas_nome_novo',
      sql`${t.nomeNovo} is null or ${t.nomeNovo} ~ '^(?=.{1,15}$)(?!\\d+$)[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$'`,
    ),
    check(
      'acoes_remotas_parametros',
      sql`(${t.acao} = 'renomear_computador' and ${t.nomeNovo} is not null and ${t.alvo} is null) or (${t.acao} in ('servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar') and ${t.alvo} is not null and ${t.nomeNovo} is null and not ${t.reiniciarDepois} and not ${t.atualizarNomeSistema}) or (${t.acao} <> 'renomear_computador' and ${t.acao} not in ('servico_parar', 'servico_iniciar', 'servico_reiniciar', 'programa_desinstalar') and ${t.nomeNovo} is null and ${t.alvo} is null and not ${t.reiniciarDepois} and not ${t.atualizarNomeSistema})`,
    ),
    check(
      'acoes_remotas_alvo',
      sql`${t.alvo} is null or (${t.acao} like 'servico\\_%' and ${t.alvo} ~ '^[A-Za-z0-9_.-]{1,80}$') or (${t.acao} = 'programa_desinstalar' and char_length(${t.alvo}) between 1 and 200 and ${t.alvo} !~ '[\\u0001-\\u001f\\u007f-\\u009f]')`,
    ),
    check('acoes_remotas_fechamento', sql`(${t.concluidaEm} is null) = (${t.resultado} is null)`),
    index('acoes_remotas_maquina_idx').on(t.maquinaId, t.pedidaEm),
  ],
);

// ---------- The msinfo32 file (.nfo) of a machine (2026-10-30; docs/superpowers/specs/2026-10-30-inventario-ampliado-e-nfo-design.md) ----------
// One row per file the agent sent for an action `gerar_nfo`. INSERT ONLY for the application: the rows are made by nfo_registrar() and
// removed, once expired, by nfo_apagar_vencidos() (retention). The file itself is in the private object store (`chave_objeto`), gzipped.
// It carries processes, environment variables and user names, so only who has `baixar_nfo` sees these rows.

export const maquinaNfo = pgTable(
  'maquina_nfo',
  {
    id: id(),
    clienteId: uuid('cliente_id').notNull(),
    maquinaId: uuid('maquina_id').notNull(),
    acaoId: uuid('acao_id')
      .notNull()
      .unique('maquina_nfo_acao_unica')
      .references(() => acoesRemotas.id),
    pedidoPorId: uuid('pedido_por_id').references(() => usuarios.id),
    geradoEm: agora('gerado_em'),
    tamanhoBytes: integer('tamanho_bytes').notNull(),
    tamanhoCompactadoBytes: integer('tamanho_compactado_bytes').notNull(),
    sha256: text('sha256').notNull(),
    chaveObjeto: text('chave_objeto').notNull(),
    expiraEm: ts('expira_em').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'maquina_nfo_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    check(
      'maquina_nfo_tamanhos',
      sql`${t.tamanhoBytes} between 1 and 268435456 and ${t.tamanhoCompactadoBytes} between 1 and 67108864`,
    ),
    check('maquina_nfo_sha256', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    index('maquina_nfo_maquina_idx').on(t.maquinaId, t.geradoEm),
    index('maquina_nfo_expira_idx').on(t.expiraEm),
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

// ---------- Chamados (stage 3) ----------

export const categorias = pgTable('categorias', {
  id: id(),
  // Null for global categories.
  clienteId: uuid('cliente_id').references(() => clientes.id),
  nome: text('nome').notNull(),
});

export const chamados = pgTable(
  'chamados',
  {
    id: id(),
    // Set by a database trigger: per-customer sequence without gaps.
    numero: integer('numero').notNull().default(0),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    unidadeId: uuid('unidade_id'),
    setorId: uuid('setor_id'),
    maquinaId: uuid('maquina_id'),
    solicitanteId: uuid('solicitante_id'),
    solicitanteNome: text('solicitante_nome'),
    titulo: text('titulo').notNull(),
    descricao: text('descricao').notNull(),
    urgenciaDeclarada: urgencia('urgencia_declarada').notNull(),
    urgenciaConfirmada: urgencia('urgencia_confirmada'),
    categoriaId: uuid('categoria_id').references(() => categorias.id),
    status: statusChamado('status').notNull().default('aberto'),
    responsavelId: uuid('responsavel_id').references(() => usuarios.id),
    abertoEm: agora('aberto_em'),
    primeiroAtendimentoEm: ts('primeiro_atendimento_em'),
    prazoPrimeiroAtendimento: ts('prazo_primeiro_atendimento').notNull(),
    // Null while paused (the resolution clock is stopped).
    prazoResolucao: ts('prazo_resolucao'),
    resolvidoEm: ts('resolvido_em'),
    prazoConfirmacao: ts('prazo_confirmacao'),
    fechadoEm: ts('fechado_em'),
    resumoSolucao: text('resumo_solucao'),
    reaberturas: integer('reaberturas').notNull().default(0),
    chamadoOrigemId: uuid('chamado_origem_id'),
    // Where to reach the requester (phone or extension), asked on the portal form (stage 4).
    contatoRetorno: text('contato_retorno'),
    // One key per attempt to open a ticket, generated by the portal form when the person starts
    // typing (step 12). A re-send after a lost answer reuses it and gets the same ticket back.
    chaveEnvio: uuid('chave_envio'),
  },
  (t) => [
    unique('chamados_id_cliente_unico').on(t.id, t.clienteId),
    unique('chamados_numero_cliente_unico').on(t.clienteId, t.numero),
    foreignKey({
      name: 'chamados_unidade_fk',
      columns: [t.unidadeId, t.clienteId],
      foreignColumns: [unidades.id, unidades.clienteId],
    }),
    foreignKey({
      name: 'chamados_setor_fk',
      columns: [t.setorId, t.unidadeId, t.clienteId],
      foreignColumns: [setores.id, setores.unidadeId, setores.clienteId],
    }),
    foreignKey({
      name: 'chamados_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    foreignKey({
      name: 'chamados_solicitante_fk',
      columns: [t.solicitanteId, t.clienteId],
      foreignColumns: [usuarioCliente.usuarioId, usuarioCliente.clienteId],
    }),
    foreignKey({
      name: 'chamados_origem_fk',
      columns: [t.chamadoOrigemId, t.clienteId],
      foreignColumns: [t.id, t.clienteId],
    }),
    check(
      'chamados_contato_retorno',
      sql`${t.contatoRetorno} is null or length(${t.contatoRetorno}) between 1 and 60`,
    ),
    check('chamados_setor_exige_unidade', sql`${t.setorId} is null or ${t.unidadeId} is not null`),
    index('chamados_status_idx').on(t.status),
    index('chamados_responsavel_idx').on(t.responsavelId),
    index('chamados_maquina_idx').on(t.maquinaId),
    // Unique per customer and requester, so one user's key never blocks another's.
    uniqueIndex('chamados_chave_envio_unica')
      .on(t.clienteId, t.solicitanteId, t.chaveEnvio)
      .where(sql`${t.chaveEnvio} is not null`),
    trigrama('chamados_titulo_trgm', t.titulo),
  ],
);

export const chamadoEventos = pgTable(
  'chamado_eventos',
  {
    id: id(),
    chamadoId: uuid('chamado_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    tipo: tipoEventoChamado('tipo').notNull(),
    // Null = system (scheduled jobs).
    autorId: uuid('autor_id').references(() => usuarios.id),
    dados: jsonb('dados'),
    criadoEm: agora('criado_em'),
  },
  (t) => [
    foreignKey({
      name: 'chamado_eventos_chamado_fk',
      columns: [t.chamadoId, t.clienteId],
      foreignColumns: [chamados.id, chamados.clienteId],
    }),
    index('chamado_eventos_chamado_idx').on(t.chamadoId, t.criadoEm),
  ],
);

export const chamadoComentarios = pgTable(
  'chamado_comentarios',
  {
    id: id(),
    chamadoId: uuid('chamado_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    autorId: uuid('autor_id')
      .notNull()
      .references(() => usuarios.id),
    texto: text('texto').notNull(),
    interno: boolean('interno').notNull().default(true),
    criadoEm: agora('criado_em'),
  },
  (t) => [
    foreignKey({
      name: 'chamado_comentarios_chamado_fk',
      columns: [t.chamadoId, t.clienteId],
      foreignColumns: [chamados.id, chamados.clienteId],
    }),
    index('chamado_comentarios_chamado_idx').on(t.chamadoId, t.criadoEm),
  ],
);

/**
 * Ticket attachments (stage 4). The object key is random; the original name is display-only.
 * Born `pendente`; only the verification job (glpi_sistema) sets `aprovado`/`bloqueado`.
 */
export const chamadoAnexos = pgTable(
  'chamado_anexos',
  {
    id: id(),
    chamadoId: uuid('chamado_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    enviadoPorId: uuid('enviado_por_id')
      .notNull()
      .references(() => usuarios.id),
    nomeOriginal: text('nome_original').notNull(),
    arquivoStorageKey: uuid('arquivo_storage_key').notNull().unique().defaultRandom(),
    tipoMime: text('tipo_mime', { enum: TIPOS_MIME_ANEXO }).notNull(),
    tamanho: integer('tamanho').notNull(),
    statusVerificacao: statusVerificacaoAnexo('status_verificacao').notNull().default('pendente'),
    motivoBloqueio: text('motivo_bloqueio'),
    metadadosRemovidosEm: ts('metadados_removidos_em').notNull(),
    verificadoEm: ts('verificado_em'),
    criadoEm: agora('criado_em'),
  },
  (t) => [
    foreignKey({
      name: 'chamado_anexos_chamado_fk',
      columns: [t.chamadoId, t.clienteId],
      foreignColumns: [chamados.id, chamados.clienteId],
    }),
    index('chamado_anexos_chamado_idx').on(t.chamadoId),
    index('chamado_anexos_pendentes_idx')
      .on(t.criadoEm)
      .where(sql`${t.statusVerificacao} = 'pendente'`),
    check(
      'chamado_anexos_tipo_mime',
      sql`${t.tipoMime} in (${sql.raw(TIPOS_MIME_ANEXO.map((m) => `'${m}'`).join(', '))})`,
    ),
    check('chamado_anexos_tamanho', sql`${t.tamanho} > 0`),
    check('chamado_anexos_nome', sql`length(${t.nomeOriginal}) between 1 and 255`),
    check(
      'chamado_anexos_verificacao',
      sql`(${t.statusVerificacao} = 'pendente' and ${t.verificadoEm} is null and ${t.motivoBloqueio} is null) or (${t.statusVerificacao} = 'aprovado' and ${t.verificadoEm} is not null and ${t.motivoBloqueio} is null) or (${t.statusVerificacao} = 'bloqueado' and ${t.verificadoEm} is not null and length(${t.motivoBloqueio}) between 1 and 200)`,
    ),
  ],
);

export const pausas = pgTable(
  'pausas',
  {
    id: id(),
    chamadoId: uuid('chamado_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    motivo: motivoPausa('motivo').notNull(),
    inicio: agora('inicio'),
    fim: ts('fim'),
  },
  (t) => [
    foreignKey({
      name: 'pausas_chamado_fk',
      columns: [t.chamadoId, t.clienteId],
      foreignColumns: [chamados.id, chamados.clienteId],
    }),
    index('pausas_chamado_idx').on(t.chamadoId),
  ],
);

// Stage 6 (docs/etapa-6.md, "Base de conhecimento"; D5): knowledge base articles. Internal = the team; public = the customers read it in
// the portal, which the database allows only for a GENERIC, reviewed article without customer names, addresses, IPs, AnyDesk ids or
// passwords (trigger in migration 0032). The text is plain text. Nothing is deleted: an article is archived.
export const artigos = pgTable(
  'artigos',
  {
    id: id(),
    titulo: text('titulo').notNull(),
    corpo: text('corpo').notNull().default(''),
    categoriaId: uuid('categoria_id').references(() => categorias.id),
    // Null = generic. A public article is always generic.
    clienteId: uuid('cliente_id').references(() => clientes.id),
    modeloEquipamento: text('modelo_equipamento'),
    visibilidade: visibilidadeArtigo('visibilidade').notNull().default('interno'),
    responsavelId: uuid('responsavel_id')
      .notNull()
      .references(() => usuarios.id),
    // The ticket the article was made from (the link stays).
    chamadoOrigemId: uuid('chamado_origem_id').references(() => chamados.id),
    criadoEm: agora('criado_em'),
    atualizadoEm: agora('atualizado_em'),
    // The last deliberate review (a person looked at it and said it is still right); publishing needs one.
    revisadoEm: ts('revisado_em'),
    revisadoPorId: uuid('revisado_por_id').references(() => usuarios.id),
    publicadoEm: ts('publicado_em'),
    arquivado: boolean('arquivado').notNull().default(false),
  },
  (t) => [
    index('artigos_visibilidade_idx').on(t.visibilidade),
    index('artigos_cliente_idx').on(t.clienteId),
    index('artigos_chamado_origem_idx').on(t.chamadoOrigemId),
    check('artigos_titulo', sql`char_length(${t.titulo}) between 3 and 120`),
    check('artigos_corpo', sql`char_length(${t.corpo}) <= 20000`),
    check(
      'artigos_publico_generico_e_revisado',
      sql`${t.visibilidade} <> 'publico' or (${t.clienteId} is null and ${t.revisadoEm} is not null and ${t.revisadoPorId} is not null and ${t.publicadoEm} is not null)`,
    ),
  ],
);

// What each article said BEFORE each edit. Insert only (a trigger writes it; the application has no UPDATE or DELETE on it).
export const artigoVersoes = pgTable(
  'artigo_versoes',
  {
    id: id(),
    artigoId: uuid('artigo_id')
      .notNull()
      .references(() => artigos.id),
    versao: integer('versao').notNull(),
    titulo: text('titulo').notNull(),
    corpo: text('corpo').notNull(),
    autorId: uuid('autor_id').references(() => usuarios.id),
    criadoEm: agora('criado_em'),
  },
  (t) => [
    unique('artigo_versoes_unica').on(t.artigoId, t.versao),
    index('artigo_versoes_artigo_idx').on(t.artigoId),
  ],
);

// Stage 6 (docs/etapa-6.md, "QR code por máquina"; D7): the token printed in the QR code of a machine. Replaced when the team makes a new
// code (the old one then answers like an unknown one). One row per machine. The token stands for the machine and holds no datum of it.
export const maquinaQr = pgTable(
  'maquina_qr',
  {
    maquinaId: uuid('maquina_id').primaryKey(),
    clienteId: uuid('cliente_id').notNull(),
    token: text('token').notNull().unique(),
    versao: integer('versao').notNull().default(1),
    geradoEm: agora('gerado_em'),
    geradoPorId: uuid('gerado_por_id')
      .notNull()
      .references(() => usuarios.id),
  },
  (t) => [
    foreignKey({
      name: 'maquina_qr_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    check('maquina_qr_token_formato', sql`${t.token} ~ '^[A-Za-z0-9_-]{22}$'`),
  ],
);

// Stage 6 (docs/etapa-6.md, "Entrada e saída de equipamento"; D8): a piece of customer equipment that comes into the store and leaves
// again, tied to a ticket. One row per piece: the entry is inserted; the exit is the single closing update (a trigger allows nothing else
// and nothing is deleted). A piece with no exit is "in the store's hands".
export const equipamentosEmprestimo = pgTable(
  'equipamentos_emprestimo',
  {
    id: id(),
    clienteId: uuid('cliente_id').notNull(),
    chamadoId: uuid('chamado_id').notNull(),
    maquinaId: uuid('maquina_id'),
    descricao: text('descricao').notNull(),
    identificacao: text('identificacao'),
    // Entry: the person of the customer who handed it in, and the team user who received it.
    entreguePor: text('entregue_por').notNull(),
    recebidoPorId: uuid('recebido_por_id')
      .notNull()
      .references(() => usuarios.id),
    entradaEm: agora('entrada_em'),
    // Exit (all or none): who it was given back to, which team user gave it back, when and why.
    saidaEm: ts('saida_em'),
    devolvidoA: text('devolvido_a'),
    devolvidoPorId: uuid('devolvido_por_id').references(() => usuarios.id),
    motivoDaSaida: text('motivo_da_saida'),
  },
  (t) => [
    foreignKey({
      name: 'equipamentos_chamado_fk',
      columns: [t.chamadoId, t.clienteId],
      foreignColumns: [chamados.id, chamados.clienteId],
    }),
    foreignKey({
      name: 'equipamentos_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    index('equipamentos_chamado_idx').on(t.chamadoId),
    index('equipamentos_na_loja_idx')
      .on(t.clienteId)
      .where(sql`${t.saidaEm} is null`),
    check('equipamentos_descricao', sql`char_length(${t.descricao}) between 3 and 200`),
    check(
      'equipamentos_saida_completa',
      sql`(${t.saidaEm} is null and ${t.devolvidoA} is null and ${t.devolvidoPorId} is null and ${t.motivoDaSaida} is null)
        or (${t.saidaEm} is not null and ${t.devolvidoA} is not null and ${t.devolvidoPorId} is not null and ${t.motivoDaSaida} is not null and ${t.saidaEm} >= ${t.entradaEm})`,
    ),
  ],
);

export const visitas = pgTable(
  'visitas',
  {
    id: id(),
    chamadoId: uuid('chamado_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    tecnicoId: uuid('tecnico_id')
      .notNull()
      .references(() => usuarios.id),
    agendadaPara: ts('agendada_para'),
    saidaEm: ts('saida_em'),
    chegadaEm: ts('chegada_em'),
    retornoEm: ts('retorno_em'),
    observacoes: text('observacoes'),
  },
  (t) => [
    foreignKey({
      name: 'visitas_chamado_fk',
      columns: [t.chamadoId, t.clienteId],
      foreignColumns: [chamados.id, chamados.clienteId],
    }),
  ],
);

export const sessoesRemotas = pgTable(
  'sessoes_remotas',
  {
    id: id(),
    chamadoId: uuid('chamado_id').notNull(),
    maquinaId: uuid('maquina_id').notNull(),
    tecnicoId: uuid('tecnico_id')
      .notNull()
      .references(() => usuarios.id),
    clienteId: uuid('cliente_id').notNull(),
    modo: modoAcesso('modo').notNull(),
    pessoaAceitouNome: text('pessoa_aceitou_nome'),
    iniciadaEm: agora('iniciada_em'),
    encerradaEm: ts('encerrada_em'),
    resultado: resultadoSessao('resultado').notNull().default('tentativa'),
    confirmadaPeloAgente: boolean('confirmada_pelo_agente').notNull().default(false),
  },
  (t) => [
    foreignKey({
      name: 'sessoes_remotas_chamado_fk',
      columns: [t.chamadoId, t.clienteId],
      foreignColumns: [chamados.id, chamados.clienteId],
    }),
    foreignKey({
      name: 'sessoes_remotas_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    index('sessoes_remotas_chamado_idx').on(t.chamadoId),
  ],
);

// ---------- SLA, expediente e feriados ----------

export const politicasSla = pgTable(
  'politicas_sla',
  {
    id: id(),
    // Null = default policy.
    clienteId: uuid('cliente_id').references(() => clientes.id),
    urgencia: urgencia('urgencia').notNull(),
    prazoRespostaMin: integer('prazo_resposta_min').notNull(),
    prazoResolucaoMin: integer('prazo_resolucao_min').notNull(),
    resolucaoContagem: contagemSla('resolucao_contagem').notNull(),
    alertaPercentual: smallint('alerta_percentual').notNull().default(80),
    escalarSemResponsavelMin: integer('escalar_sem_responsavel_min'),
  },
  (t) => [
    uniqueIndex('politicas_sla_cliente_urgencia_unico').on(
      sql`coalesce(${t.clienteId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.urgencia,
    ),
    check(
      'politicas_sla_valores',
      sql`${t.prazoRespostaMin} > 0 and ${t.prazoResolucaoMin} > 0 and ${t.alertaPercentual} between 1 and 99`,
    ),
  ],
);

export const horariosExpediente = pgTable(
  'horarios_expediente',
  {
    id: id(),
    diaSemana: smallint('dia_semana').notNull().unique(),
    inicio: time('inicio').notNull(),
    fim: time('fim').notNull(),
    pausaInicio: time('pausa_inicio'),
    pausaFim: time('pausa_fim'),
  },
  (t) => [
    check(
      'horarios_expediente_valores',
      sql`${t.diaSemana} between 0 and 6 and ${t.fim} > ${t.inicio}`,
    ),
    check(
      'horarios_expediente_pausa',
      sql`(${t.pausaInicio} is null and ${t.pausaFim} is null) or (${t.pausaInicio} > ${t.inicio} and ${t.pausaFim} > ${t.pausaInicio} and ${t.pausaFim} < ${t.fim})`,
    ),
  ],
);

export const feriados = pgTable(
  'feriados',
  {
    id: id(),
    data: date('data').notNull().unique(),
    descricao: text('descricao').notNull(),
    tipo: tipoFeriado('tipo').notNull(),
    horarioInicio: time('horario_inicio'),
    horarioFim: time('horario_fim'),
  },
  (t) => [
    check(
      'feriados_horario',
      sql`(${t.tipo} = 'fechado' and ${t.horarioInicio} is null and ${t.horarioFim} is null) or (${t.tipo} = 'horario_reduzido' and ${t.horarioFim} > ${t.horarioInicio})`,
    ),
  ],
);

// ---------- Privacidade (LGPD) ----------

/** Copy/deletion requests made by customer users (stage 4). Handled manually by the team. */
export const solicitacoesLgpd = pgTable(
  'solicitacoes_lgpd',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id),
    tipo: tipoSolicitacaoLgpd('tipo').notNull(),
    status: statusSolicitacaoLgpd('status').notNull().default('aberta'),
    criadaEm: agora('criada_em'),
    // When the request ended: concluded OR refused.
    concluidaEm: ts('concluida_em'),
    observacoesInternas: text('observacoes_internas'),
    // Why a request was refused (a retention duty). The person reads it.
    motivoRecusa: text('motivo_recusa'),
    // The copy of the person's own data, made by the team; deleted after 7 days (step 13).
    copiaConteudo: jsonb('copia_conteudo'),
    copiaGeradaEm: ts('copia_gerada_em'),
    copiaExpiraEm: ts('copia_expira_em'),
  },
  (t) => [
    check(
      'solicitacoes_lgpd_conclusao',
      sql`(${t.status}::text in ('concluida', 'recusada')) = (${t.concluidaEm} is not null)`,
    ),
    check(
      'solicitacoes_lgpd_recusa',
      sql`(${t.status}::text = 'recusada') = (${t.motivoRecusa} is not null) and (${t.motivoRecusa} is null or length(${t.motivoRecusa}) between 10 and 500)`,
    ),
    check(
      'solicitacoes_lgpd_copia',
      sql`(${t.copiaGeradaEm} is null) = (${t.copiaExpiraEm} is null) and (${t.copiaConteudo} is null or (${t.copiaGeradaEm} is not null and ${t.tipo} = 'copia'))`,
    ),
    index('solicitacoes_lgpd_cliente_idx').on(t.clienteId, t.criadaEm),
    // One open request of each kind per person (blocks spamming the team).
    uniqueIndex('solicitacoes_lgpd_aberta_unica')
      .on(t.usuarioId, t.tipo)
      .where(sql`${t.status} in ('aberta', 'em_andamento')`),
  ],
);

// ---------- Notificações ----------

export const notificacoes = pgTable(
  'notificacoes',
  {
    id: id(),
    // Null for the Telegram group.
    destinatarioId: uuid('destinatario_id').references(() => usuarios.id),
    clienteId: uuid('cliente_id').references(() => clientes.id),
    canal: canalNotificacao('canal').notNull(),
    tipo: tipoNotificacao('tipo').notNull(),
    // Usually a ticket id.
    referenciaId: uuid('referencia_id'),
    status: statusNotificacao('status').notNull().default('pendente'),
    tentativas: integer('tentativas').notNull().default(0),
    proximaTentativaEm: ts('proxima_tentativa_em'),
    criadaEm: agora('criada_em'),
    enviadaEm: ts('enviada_em'),
    lidaEm: ts('lida_em'),
    // Step 11: for a customer 'status_alterado' notice, the new status code (translated by the
    // portal). Never free text.
    detalhe: text('detalhe'),
  },
  (t) => [
    index('notificacoes_destinatario_idx').on(t.destinatarioId, t.lidaEm),
    index('notificacoes_fila_idx').on(t.status, t.proximaTentativaEm),
  ],
);

/**
 * Step 11: which e-mail notices a customer user wants. No row means everything on. Access and
 * security e-mails (invitation, password recovery, new device) never consult this table.
 */
export const preferenciasAviso = pgTable('preferencias_aviso', {
  usuarioId: uuid('usuario_id')
    .primaryKey()
    .references(() => usuarios.id),
  emailStatus: boolean('email_status').notNull().default(true),
  emailResposta: boolean('email_resposta').notNull().default(true),
  // Customer manager only: also hear about colleagues' tickets of the units they manage.
  // Off by default (David, 2026-10-18); has no effect for anyone who is not a manager.
  avisosEquipe: boolean('avisos_equipe').notNull().default(false),
  atualizadoEm: agora('atualizado_em'),
});

/** One row per delivery attempt (insert only). `erro` holds a code, never URL or token. */
export const notificacaoEnvios = pgTable('notificacao_envios', {
  id: id(),
  notificacaoId: uuid('notificacao_id')
    .notNull()
    .references(() => notificacoes.id),
  tentativa: integer('tentativa').notNull(),
  sucesso: boolean('sucesso').notNull(),
  erro: text('erro'),
  ocorridoEm: agora('ocorrido_em'),
});

// Which environment this database belongs to ('producao' by default, 'teste' only where the test setup
// says so). It is read by inventario_retencao() to refuse a retention period shorter than the minimum
// anywhere but in a test database. Only the owner writes it; the application roles have no privilege on it,
// and a session setting cannot replace it (that is why it is a table and not a configuration parameter).
export const ambienteDoBanco = pgTable(
  'ambiente_do_banco',
  {
    chave: text('chave').primaryKey(),
    valor: text('valor').notNull(),
  },
  (t) => [
    check(
      'ambiente_do_banco_valores',
      sql`${t.chave} = 'ambiente' and ${t.valor} in ('producao', 'teste')`,
    ),
  ],
);

// The upgrade quotes of machines (2026-11-05, migration 0047; docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md). Money in
// integer cents. Numbered per customer by orcamento_proximo_numero(). Outside the draft only the status changes (a trigger), and
// the application never deletes a quote (only the items of a draft).
export const orcamentos = pgTable(
  'orcamentos',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    numero: integer('numero').notNull(),
    status: text('status', { enum: STATUS_ORCAMENTO }).notNull().default('rascunho'),
    validadeAte: date('validade_ate').notNull(),
    observacoes: text('observacoes'),
    totalCentavos: bigint('total_centavos', { mode: 'number' }).notNull().default(0),
    criadoPorId: uuid('criado_por_id')
      .notNull()
      .references(() => usuarios.id),
    criadoEm: agora('criado_em'),
    alteradoEm: agora('alterado_em'),
  },
  (t) => [
    unique('orcamentos_numero_por_cliente').on(t.clienteId, t.numero),
    unique('orcamentos_id_cliente_unico').on(t.id, t.clienteId),
    check(
      'orcamentos_status_valido',
      sql`${t.status} in ('rascunho', 'enviado', 'aprovado', 'recusado')`,
    ),
    check('orcamentos_total', sql`${t.totalCentavos} >= 0`),
    check('orcamentos_numero', sql`${t.numero} >= 1`),
    check(
      'orcamentos_observacoes',
      sql`${t.observacoes} is null or length(${t.observacoes}) <= 2000`,
    ),
  ],
);

export const orcamentoItens = pgTable(
  'orcamento_itens',
  {
    id: id(),
    orcamentoId: uuid('orcamento_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    maquinaId: uuid('maquina_id'),
    posicao: integer('posicao').notNull(),
    descricao: text('descricao').notNull(),
    quantidade: integer('quantidade').notNull(),
    valorUnitarioCentavos: bigint('valor_unitario_centavos', { mode: 'number' }).notNull(),
  },
  (t) => [
    // The item belongs to a quote of the SAME customer, and points (optionally) to a machine of that customer.
    foreignKey({
      name: 'orcamento_itens_orcamento_fk',
      columns: [t.orcamentoId, t.clienteId],
      foreignColumns: [orcamentos.id, orcamentos.clienteId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'orcamento_itens_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    check('orcamento_itens_descricao', sql`length(${t.descricao}) between 1 and 300`),
    check('orcamento_itens_quantidade', sql`${t.quantidade} between 1 and 999`),
    check('orcamento_itens_valor', sql`${t.valorUnitarioCentavos} between 0 and 100000000`),
    index('orcamento_itens_orcamento_idx').on(t.orcamentoId, t.posicao),
  ],
);

// ---------- The customer sheet (2026-11-07, migration 0057; docs/superpowers/specs/2026-11-07-ficha-do-cliente-design.md) ----------
// Team only. `senha_cifrada` and `valor_cifrado` hold AES-256-GCM texts and the application role has NO column privilege on them: they are
// not mapped here, and are read and set only by the functions ficha_senha_ler, ficha_senha_definir and ficha_senhas_do_cliente.
export const fichaCliente = pgTable('ficha_cliente', {
  clienteId: uuid('cliente_id')
    .primaryKey()
    .references(() => clientes.id),
  inscricaoEstadual: text('inscricao_estadual'),
  telefonePrincipal: text('telefone_principal'),
  horarioFuncionamento: text('horario_funcionamento'),
  dataCadastro: date('data_cadastro'),
  tecnicoResponsavel: text('tecnico_responsavel'),
  atualizadoEm: agora('atualizado_em'),
  atualizadoPorId: uuid('atualizado_por_id').references(() => usuarios.id),
});

export const fichaContatos = pgTable(
  'ficha_contatos',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    funcao: text('funcao').notNull(),
    nome: text('nome'),
    email: text('email'),
    telefone: text('telefone'),
    posicao: integer('posicao').notNull(),
  },
  (t) => [
    unique('ficha_contatos_id_cliente_unico').on(t.id, t.clienteId),
    index('ficha_contatos_cliente_idx').on(t.clienteId, t.posicao),
  ],
);

export const fichaAtivos = pgTable(
  'ficha_ativos',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    tipo: text('tipo').notNull(),
    nome: text('nome'),
    marcaModelo: text('marca_modelo'),
    ipAcesso: text('ip_acesso'),
    usuario: text('usuario'),
    // `senha_cifrada` is NOT mapped on purpose: the application role has no privilege on it, and an INSERT of this table would list it.
    temSenha: boolean('tem_senha')
      .generatedAlwaysAs(sql`senha_cifrada IS NOT NULL`)
      .notNull(),
    observacoes: text('observacoes'),
    // Where the equipment is (2026-11-14, migration 0060): optional, the same customer, a sector needs its unit.
    unidadeId: uuid('unidade_id'),
    setorId: uuid('setor_id'),
    posicao: integer('posicao').notNull(),
  },
  (t) => [
    unique('ficha_ativos_id_cliente_unico').on(t.id, t.clienteId),
    index('ficha_ativos_cliente_idx').on(t.clienteId, t.posicao),
  ],
);

export const fichaCamposExtras = pgTable(
  'ficha_campos_extras',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    escopo: text('escopo').notNull(),
    contatoId: uuid('contato_id'),
    ativoId: uuid('ativo_id'),
    rotulo: text('rotulo').notNull(),
    secreto: boolean('secreto').notNull().default(false),
    valor: text('valor'),
    // `valor_cifrado` is NOT mapped on purpose (same reason as `senha_cifrada` of ficha_ativos).
    temValor: boolean('tem_valor')
      .generatedAlwaysAs(sql`valor IS NOT NULL OR valor_cifrado IS NOT NULL`)
      .notNull(),
    posicao: integer('posicao').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'ficha_campos_extras_contato_fk',
      columns: [t.contatoId, t.clienteId],
      foreignColumns: [fichaContatos.id, fichaContatos.clienteId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'ficha_campos_extras_ativo_fk',
      columns: [t.ativoId, t.clienteId],
      foreignColumns: [fichaAtivos.id, fichaAtivos.clienteId],
    }).onDelete('cascade'),
    index('ficha_campos_extras_cliente_idx').on(t.clienteId, t.posicao),
  ],
);

// ---------- Scheduled and repeated actions (2026-11-14, migration 0061) ----------
// The tables are read through the application role (RLS: the team, inside the portfolio) and written only by the database functions
// (agendamento_criar, agendamento_pausar, agendamento_apagar and the minute job of the system role).
export const agendamentos = pgTable(
  'agendamentos',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    nome: text('nome'),
    acao: text('acao').notNull(),
    alvo: text('alvo', { enum: ALVOS_DO_AGENDAMENTO }).notNull(),
    repeticao: text('repeticao', { enum: REPETICOES }).notNull(),
    hora: time('hora').notNull(),
    dataInicial: date('data_inicial'),
    diaDaSemana: smallint('dia_da_semana'),
    diaDoMes: smallint('dia_do_mes'),
    janelaHoras: smallint('janela_horas').notNull().default(8),
    ativo: boolean('ativo').notNull().default(true),
    proximaEm: ts('proxima_em'),
    criadoPorId: uuid('criado_por_id')
      .notNull()
      .references(() => usuarios.id),
    criadoEm: agora('criado_em'),
    apagadoEm: ts('apagado_em'),
  },
  (t) => [unique('agendamentos_id_cliente_unico').on(t.id, t.clienteId)],
);

export const agendamentoMaquinas = pgTable(
  'agendamento_maquinas',
  {
    agendamentoId: uuid('agendamento_id').notNull(),
    maquinaId: uuid('maquina_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
  },
  (t) => [
    primaryKey({ name: 'agendamento_maquinas_pk', columns: [t.agendamentoId, t.maquinaId] }),
    foreignKey({
      name: 'agendamento_maquinas_agendamento_fk',
      columns: [t.agendamentoId, t.clienteId],
      foreignColumns: [agendamentos.id, agendamentos.clienteId],
    }),
    foreignKey({
      name: 'agendamento_maquinas_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
  ],
);

/** History (insert-only): the window that opened for a schedule. */
export const agendamentoOcorrencias = pgTable(
  'agendamento_ocorrencias',
  {
    id: id(),
    agendamentoId: uuid('agendamento_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    previstaEm: ts('prevista_em').notNull(),
    fechaEm: ts('fecha_em').notNull(),
    criadoEm: agora('criado_em'),
  },
  (t) => [
    unique('agendamento_ocorrencias_id_cliente_unico').on(t.id, t.clienteId),
    unique('agendamento_ocorrencias_unica').on(t.agendamentoId, t.previstaEm),
    foreignKey({
      name: 'agendamento_ocorrencias_agendamento_fk',
      columns: [t.agendamentoId, t.clienteId],
      foreignColumns: [agendamentos.id, agendamentos.clienteId],
    }),
  ],
);

/** History (insert-only): one row per machine and occurrence. */
export const agendamentoExecucoes = pgTable(
  'agendamento_execucoes',
  {
    id: id(),
    ocorrenciaId: uuid('ocorrencia_id').notNull(),
    maquinaId: uuid('maquina_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    resultado: text('resultado', { enum: RESULTADOS_EXECUCAO_AGENDADA }).notNull(),
    motivo: text('motivo'),
    acaoId: uuid('acao_id').references(() => acoesRemotas.id),
    criadoEm: agora('criado_em'),
  },
  (t) => [
    unique('agendamento_execucoes_unica').on(t.ocorrenciaId, t.maquinaId),
    foreignKey({
      name: 'agendamento_execucoes_ocorrencia_fk',
      columns: [t.ocorrenciaId, t.clienteId],
      foreignColumns: [agendamentoOcorrencias.id, agendamentoOcorrencias.clienteId],
    }),
    foreignKey({
      name: 'agendamento_execucoes_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    index('agendamento_execucoes_maquina_idx').on(t.maquinaId),
  ],
);

/** History (insert-only): the window of an occurrence was closed. */
export const agendamentoFechamentos = pgTable(
  'agendamento_fechamentos',
  {
    ocorrenciaId: uuid('ocorrencia_id').primaryKey(),
    clienteId: uuid('cliente_id').notNull(),
    criadoEm: agora('criado_em'),
  },
  (t) => [
    foreignKey({
      name: 'agendamento_fechamentos_ocorrencia_fk',
      columns: [t.ocorrenciaId, t.clienteId],
      foreignColumns: [agendamentoOcorrencias.id, agendamentoOcorrencias.clienteId],
    }),
  ],
);

// ---------- The backup the team expects (2026-11-14, migration 0062) ----------
// Read through the application role (RLS: the team, inside the portfolio); written only by backup_esperado_definir.
export const backupEsperado = pgTable(
  'backup_esperado',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    // null = the default of the whole customer.
    maquinaId: uuid('maquina_id'),
    programa: text('programa', { enum: OPCOES_DE_BACKUP }).notNull(),
    diasMaximos: smallint('dias_maximos').notNull().default(3),
    atualizadoPorId: uuid('atualizado_por_id').references(() => usuarios.id),
    atualizadoEm: agora('atualizado_em'),
  },
  (t) => [
    foreignKey({
      name: 'backup_esperado_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    uniqueIndex('backup_esperado_do_cliente')
      .on(t.clienteId)
      .where(sql`${t.maquinaId} is null`),
    uniqueIndex('backup_esperado_da_maquina')
      .on(t.maquinaId)
      .where(sql`${t.maquinaId} is not null`),
  ],
);

// ---------- Events of the agent (2026-11-15, migration 0063) ----------
// History, insert-only. The agent writes through agente_eventos_registrar; the application role only reads (RLS: the team, inside the portfolio).
export const agenteEventos = pgTable(
  'agente_eventos',
  {
    id: id(),
    clienteId: uuid('cliente_id')
      .notNull()
      .references(() => clientes.id),
    maquinaId: uuid('maquina_id').notNull(),
    codigo: text('codigo').notNull(),
    ocorridoEm: ts('ocorrido_em').notNull(),
    recebidoEm: agora('recebido_em'),
  },
  (t) => [
    foreignKey({
      name: 'agente_eventos_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
    unique('agente_eventos_unico').on(t.maquinaId, t.codigo, t.ocorridoEm),
    index('agente_eventos_cliente_idx').on(t.clienteId, t.ocorridoEm),
    index('agente_eventos_recebido_idx').on(t.recebidoEm),
  ],
);

// ---------- The machine report: reference prices and the memory kind typed by a technician (2026-11-15, migration 0064) ----------
// Read through the application role (the team); written only by the database functions.
export const precosDeReferencia = pgTable('precos_de_referencia', {
  chave: text('chave').primaryKey(),
  minimoCentavos: integer('minimo_centavos').notNull(),
  medianoCentavos: integer('mediano_centavos').notNull(),
  maximoCentavos: integer('maximo_centavos').notNull(),
  lojas: smallint('lojas').notNull().default(0),
  fonte: text('fonte').notNull().default('manual'),
  atualizadoPorId: uuid('atualizado_por_id').references(() => usuarios.id),
  atualizadoEm: agora('atualizado_em'),
});

// The Windows tweaks (2026-11-19, migration 0065; docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md). The catalog is the
// same list as packages/shared/src/ajustes.ts; the state of each machine is written only by the result function of the agent.
export const ajustesCatalogo = pgTable('ajustes_catalogo', {
  id: text('id').primaryKey(),
  classe: text('classe', { enum: ['essencial', 'avancado'] }).notNull(),
  reinicia: boolean('reinicia').notNull().default(false),
});

export const ajustesDaMaquina = pgTable(
  'ajustes_da_maquina',
  {
    maquinaId: uuid('maquina_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    ajuste: text('ajuste')
      .notNull()
      .references(() => ajustesCatalogo.id),
    estado: text('estado', {
      enum: ['aplicado', 'nao_aplicado', 'parcial', 'desconhecido'],
    }).notNull(),
    atualizadoEm: agora('atualizado_em'),
    porId: uuid('por_id').references(() => usuarios.id),
  },
  (t) => [
    primaryKey({ name: 'ajustes_da_maquina_pk', columns: [t.maquinaId, t.ajuste] }),
    foreignKey({
      name: 'ajustes_da_maquina_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
  ],
);

export const maquinaMemoriaManual = pgTable(
  'maquina_memoria_manual',
  {
    maquinaId: uuid('maquina_id').primaryKey(),
    clienteId: uuid('cliente_id').notNull(),
    tipo: text('tipo', { enum: ['DDR3', 'DDR4', 'DDR5'] }).notNull(),
    atualizadoPorId: uuid('atualizado_por_id').references(() => usuarios.id),
    atualizadoEm: agora('atualizado_em'),
  },
  (t) => [
    foreignKey({
      name: 'maquina_memoria_manual_maquina_fk',
      columns: [t.maquinaId, t.clienteId],
      foreignColumns: [maquinas.id, maquinas.clienteId],
    }),
  ],
);

// Packages of Windows tweaks (2026-12-04, migration 0072): a named, ordered list of tweaks of the catalog. Changed only by database
// functions (every change audited); the application role only reads them.
export const pacotesDeAjustes = pgTable('pacotes_de_ajustes', {
  id: id(),
  // null = a general package, useful to every customer.
  clienteId: uuid('cliente_id').references(() => clientes.id),
  nome: text('nome').notNull(),
  criadoPorId: uuid('criado_por_id')
    .notNull()
    .references(() => usuarios.id),
  criadoEm: agora('criado_em'),
  alteradoEm: agora('alterado_em'),
});

export const pacoteAjustesItens = pgTable(
  'pacote_ajustes_itens',
  {
    pacoteId: uuid('pacote_id')
      .notNull()
      .references(() => pacotesDeAjustes.id, { onDelete: 'cascade' }),
    ajusteId: text('ajuste_id')
      .notNull()
      .references(() => ajustesCatalogo.id),
    posicao: integer('posicao').notNull(),
  },
  (t) => [primaryKey({ columns: [t.pacoteId, t.ajusteId] })],
);

// Batch of Windows tweaks (2026-12-04, migration 0072): one customer, one action, an ordered copy of the tweaks and up to 100 machines.
// Changed only by database functions; the application role only reads them. A machine is in at most one ACTIVE batch.
export const lotesDeAjustes = pgTable('lotes_de_ajustes', {
  id: id(),
  clienteId: uuid('cliente_id')
    .notNull()
    .references(() => clientes.id),
  acao: text('acao', { enum: ['aplicar', 'desfazer'] }).notNull(),
  ajustes: text('ajustes').array().notNull(),
  estado: text('estado', { enum: ['na_fila', 'em_andamento', 'concluido', 'cancelado'] })
    .notNull()
    .default('na_fila'),
  criadoPorId: uuid('criado_por_id')
    .notNull()
    .references(() => usuarios.id),
  criadoEm: agora('criado_em'),
  encerradoEm: ts('encerrado_em'),
});

export const loteAjustesMaquinas = pgTable(
  'lote_ajustes_maquinas',
  {
    loteId: uuid('lote_id')
      .notNull()
      .references(() => lotesDeAjustes.id),
    maquinaId: uuid('maquina_id').notNull(),
    clienteId: uuid('cliente_id').notNull(),
    estado: text('estado', { enum: ['na_fila', 'em_andamento', 'concluida', 'falhou', 'pulada', 'cancelada'] })
      .notNull()
      .default('na_fila'),
    motivoPulo: text('motivo_pulo'),
    motivoFalha: text('motivo_falha'),
    ajusteAtual: text('ajuste_atual'),
    posicaoAtual: integer('posicao_atual').notNull().default(0),
    acaoAtualId: uuid('acao_atual_id').references(() => acoesRemotas.id),
    atualizadoEm: agora('atualizado_em'),
  },
  (t) => [
    primaryKey({ columns: [t.loteId, t.maquinaId] }),
    foreignKey({ columns: [t.maquinaId, t.clienteId], foreignColumns: [maquinas.id, maquinas.clienteId] }),
    uniqueIndex('lote_ajustes_maquinas_ativa')
      .on(t.maquinaId)
      .where(sql`${t.estado} in ('na_fila', 'em_andamento')`),
  ],
);
