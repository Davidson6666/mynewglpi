import { MOTIVOS_AUDITORIA } from '@glpi/shared';

/** Refusal reasons accepted by the audit `motivo` key. */
export const MOTIVOS_AUDITORIA_ANEXO_TESTE = MOTIVOS_AUDITORIA.filter((m) =>
  /^(anexo|tipo|imagem|pdf)_/.test(m),
);
