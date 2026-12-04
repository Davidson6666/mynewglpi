import { z } from 'zod';
import { PERFIS, PERMISSOES } from './permissoes.js';
import { MOTIVOS_RECUSA_ANEXO } from './portal.js';
import { FORMATOS_RELATORIO, TIPOS_RELATORIO } from './relatorios.js';

export const ACOES_AUDITORIA = [
  'login_sucesso',
  'login_falha',
  'login_bloqueado',
  'logout',
  'mfa_ativado',
  'convite_criado',
  'convite_aceito',
  'usuario_desativado',
  'usuario_reativado',
  'perfis_alterados',
  'permissoes_alteradas',
  'acesso_redefinido',
  'senha_redefinida',
  // Stage 2
  'cliente_criado',
  'cliente_alterado',
  'cliente_desativado',
  'cliente_reativado',
  'unidade_criada',
  'unidade_alterada',
  'unidade_desativada',
  'unidade_reativada',
  'setor_criado',
  'setor_alterado',
  'setor_desativado',
  'setor_reativado',
  'maquina_criada',
  'maquina_alterada',
  'maquina_desativada',
  'maquina_reativada',
  'contrato_criado',
  'contrato_alterado',
  'contrato_desativado',
  'contrato_reativado',
  'carteira_alterada',
  'unidades_usuario_alteradas',
  'importacao_realizada',
  // Stage 3
  'dado_sensivel_visualizado',
  'acesso_negado',
  'feriado_criado',
  'feriado_removido',
  'expediente_alterado',
  'politica_sla_alterada',
  // Stage 4 (customer portal; shown in the customer manager's "Acessos" panel)
  'chamado_aberto',
  'chamado_comentado',
  'chamado_confirmado',
  'chamado_reaberto',
  'anexo_enviado',
  'anexo_baixado',
  'solicitacao_lgpd_criada',
  'solicitacao_lgpd_atualizada',
  'consentimento_whatsapp_dado',
  'consentimento_whatsapp_retirado',
  'anexo_recusado',
  // Stage 4, step 13 (LGPD requests)
  'lgpd_copia_gerada',
  'lgpd_copia_baixada',
  'lgpd_copia_apagada',
  'lgpd_exclusao_executada',
  // Stage 5 (collection agent)
  'agente_codigo_gerado',
  'agente_codigo_revogado',
  'agente_registrado',
  'agente_revogado',
  'agente_clone_detectado',
  // Stage 5, step 3: the retention of the inventory ran (total removed, never any inventory value).
  'retencao_executada',
  // Stage 5, step 6: the administrator chose (or paused) the stable version of the agent.
  'agente_distribuicao_alterada',
  // Pilot release of the agent (2026-12-03): created, paused (by itself), resumed, promoted to stable, ended.
  'agente_piloto_criado',
  'agente_piloto_pausado',
  'agente_piloto_retomado',
  'agente_piloto_promovido',
  'agente_piloto_encerrado',
  'lote_ajustes_lancado',
  'lote_ajustes_cancelado',
  'pacote_ajustes_salvo',
  'pacote_ajustes_apagado',
  // Stage 5, step 7: deployment by customer code.
  'implantacao_codigo_gerado',
  'implantacao_codigo_revogado',
  'implantacao_maquina_registrada',
  'maquina_aprovada',
  'maquina_recusada',
  // Stage 5, step 8: remote actions.
  'acao_remota_pedida',
  'acoes_remotas_ligadas',
  'acoes_remotas_desligadas',
  // Stage 6: a report was exported (its kind, period and format; never a value of the report).
  'relatorio_exportado',
  // The portal of a machine (docs/acesso-pelo-pc.md): a person opened the shortcut of this computer.
  'acesso_pc_aberto',
  // The msinfo32 file (.nfo) of a machine (2026-10-30): received from the agent, downloaded by someone of the team. Never its content.
  'nfo_recebido',
  'nfo_baixado',
  // 2026-11-05: a signed agent release published from the administrator's screen.
  'agente_versao_publicada',
  // 2026-11-05: the upgrade quotes (never the prices in the audit, only that it happened).
  'orcamento_criado',
  'orcamento_alterado',
  'orcamento_status_alterado',
  'orcamento_pdf_gerado',
  // 2026-11-05: the machine report (PDF) was generated.
  'laudo_gerado',
  'papel_de_parede_enviado',
  // 2026-11-07: the customer sheet (never a value: not a password, not a contact) and the Bling connection.
  'ficha_alterada',
  'ficha_senha_vista',
  'ficha_exportada',
  'ficha_importada',
  'bling_conectado',
  'bling_consultado',
  // 2026-11-14: scheduled and repeated actions (migration 0061).
  'agendamento_criado',
  'agendamento_alterado',
  'agendamento_apagado',
  // 2026-11-14: the backup the team expects of a machine (migration 0062).
  'backup_esperado_alterado',
  // 2026-11-15: someone read the events of a customer's machine (migration 0063).
  'diagnostico_consultado',
  // 2026-11-15: the reference prices and the memory kind typed for a machine (migration 0064).
  'preco_de_referencia_alterado',
  'memoria_da_maquina_alterada',
] as const;
export type AcaoAuditoria = (typeof ACOES_AUDITORIA)[number];

export const MOTIVOS_AUDITORIA = [
  'credenciais_invalidas',
  'usuario_inativo',
  'mfa_invalido',
  'bloqueio_email',
  'bloqueio_ip',
  ...MOTIVOS_RECUSA_ANEXO,
] as const;

const valorAuditado = z.union([
  z.string().max(500),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.string().max(200)).max(5000),
]);

/**
 * One changed field. Sensitive fields (CAMPOS_SEM_VALOR_NA_AUDITORIA) are recorded only as
 * `{ campo, alterado: true }`, never with values.
 */
const alteracaoSchema = z.union([
  z.object({ campo: z.string().max(60), antes: valorAuditado, depois: valorAuditado }).strict(),
  z.object({ campo: z.string().max(60), alterado: z.literal(true) }).strict(),
]);

/** Sensitive reads recorded in the audit (docs/etapa-3.md): field name only, never the value. */
export const CAMPOS_SENSIVEIS = [
  'anydesk_id',
  'historico_maquina',
  'sessoes_remotas',
  'inventario_maquina',
  'ficha_senha',
] as const;
export const RECURSOS_AUDITADOS = [
  'clientes',
  'maquinas',
  'chamados',
  'chamado_anexos',
  'usuarios',
] as const;

export const TIPOS_IMPORTACAO = ['clientes', 'unidades', 'setores', 'maquinas'] as const;
export type TipoImportacao = (typeof TIPOS_IMPORTACAO)[number];

// Fixed key list for auditoria.detalhes. Never add keys that could carry passwords,
// tokens or customer data. The database enforces the same key list with a CHECK.
export const detalhesAuditoriaSchema = z
  .object({
    motivo: z.enum(MOTIVOS_AUDITORIA),
    perfis_antes: z.array(z.enum(PERFIS)),
    perfis_depois: z.array(z.enum(PERFIS)),
    permissoes_antes: z.array(z.enum(PERMISSOES)),
    permissoes_depois: z.array(z.enum(PERMISSOES)),
    dispositivo_novo: z.boolean(),
    alteracoes: z.array(alteracaoSchema).max(100),
    importacao: z
      .object({
        tipo: z.enum(TIPOS_IMPORTACAO),
        arquivo: z.string().max(255),
        linhas_importadas: z.number().int().min(0),
        linhas_com_erro: z.number().int().min(0),
      })
      .strict(),
    campo: z.enum(CAMPOS_SENSIVEIS),
    maquina_id: z.uuid(),
    chamado_id: z.uuid(),
    recurso: z.enum(RECURSOS_AUDITADOS),
    recurso_id: z.uuid(),
    // Retention of the inventory (stage 5, step 3): numbers and the origin only.
    total_removido: z.number().int().min(0),
    prazo_dias: z.number().int().min(1),
    origem: z.enum(['agendada', 'manual']),
    // Stage 6: which report was exported, for which period and in which format (never a number or a name from inside it).
    relatorio: z
      .object({
        tipo: z.enum(TIPOS_RELATORIO),
        de: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        ate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        formato: z.enum(FORMATOS_RELATORIO),
      })
      .strict(),
  })
  .partial()
  .strict();

export type DetalhesAuditoria = z.infer<typeof detalhesAuditoriaSchema>;
export type Alteracao = z.infer<typeof alteracaoSchema>;

/** Fields whose values never go to the audit log (approved in docs/etapa-2.md). */
export const CAMPOS_SEM_VALOR_NA_AUDITORIA = ['anydesk_id', 'observacoes_internas'] as const;
export const CHAVES_DETALHES_AUDITORIA = Object.keys(detalhesAuditoriaSchema.shape);
