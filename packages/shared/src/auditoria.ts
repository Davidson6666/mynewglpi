import { z } from 'zod';
import { PERFIS, PERMISSOES } from './permissoes.js';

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
] as const;
export type AcaoAuditoria = (typeof ACOES_AUDITORIA)[number];

export const MOTIVOS_AUDITORIA = [
  'credenciais_invalidas',
  'usuario_inativo',
  'mfa_invalido',
  'bloqueio_email',
  'bloqueio_ip',
] as const;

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
  })
  .partial()
  .strict();

export type DetalhesAuditoria = z.infer<typeof detalhesAuditoriaSchema>;
export const CHAVES_DETALHES_AUDITORIA = Object.keys(detalhesAuditoriaSchema.shape);
