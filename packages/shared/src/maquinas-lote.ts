import { z } from 'zod';
import { LOTE_MAXIMO_MAQUINAS } from './acoes-remotas.js';

/**
 * Deactivating many machines at once (David, 2026-10-30): the machines marked in the list of a customer. The answer is the same
 * `ResultadoDoLote` of the remote actions: one line per machine, and a refusal on one never stops the others.
 */
export const desativarMaquinasEmLoteSchema = z
  .object({
    maquinaIds: z
      .array(z.uuid())
      .min(1, 'Marque ao menos uma máquina.')
      .max(LOTE_MAXIMO_MAQUINAS, 'Marque no máximo 100 máquinas por vez.')
      .refine((ids) => new Set(ids).size === ids.length, 'Há máquinas repetidas na seleção.'),
  })
  .strict();
export type DesativarMaquinasEmLote = z.infer<typeof desativarMaquinasEmLoteSchema>;
