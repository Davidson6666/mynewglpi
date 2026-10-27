import { z } from 'zod';

// Equipment that comes into the store and leaves again (stage 6, docs/etapa-6.md "Entrada e saída de equipamento"; D8). Each piece is
// tied to a ticket. The entry says who handed it in (a person of the customer) and who received it (the team); the exit says who it was
// given back to, who gave it back and why. A piece with an entry and no exit is "in the store's hands". There is no exit without an entry
// (the exit is the closing of that very record, once), and nothing is deleted.

export const ROTULO_ENTRADA_EQUIPAMENTO = 'Equipamento recebido';

const texto = (min: number, max: number, rotulo: string) =>
  z
    .string()
    .transform((v) =>
      v
        .replace(/\p{Cc}/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .pipe(
      z
        .string()
        .min(min, `${rotulo}: escreva pelo menos ${min} letras.`)
        .max(max, `${rotulo}: no máximo ${max} letras.`),
    );

export const registrarEntradaSchema = z
  .object({
    /** What it is: "Notebook Dell, sem carregador". */
    descricao: texto(3, 200, 'Equipamento'),
    /** The person of the customer who handed it in. */
    entreguePor: texto(2, 80, 'Quem entregou'),
    /** Serial number, patrimony tag or anything that identifies the piece (optional). */
    identificacao: texto(1, 60, 'Identificação').optional(),
    maquinaId: z.uuid().optional(),
  })
  .strict();
export type RegistrarEntrada = z.infer<typeof registrarEntradaSchema>;

export const registrarSaidaSchema = z
  .object({
    /** The person who received it back. */
    devolvidoA: texto(2, 80, 'Quem recebeu de volta'),
    motivo: texto(2, 300, 'Motivo'),
  })
  .strict();
export type RegistrarSaida = z.infer<typeof registrarSaidaSchema>;

export interface EquipamentoDoChamado {
  id: string;
  descricao: string;
  identificacao: string | null;
  maquina: string | null;
  entregouPor: string;
  recebidoPor: string;
  entradaEm: string;
  /** Null while the piece is still in the store. */
  saidaEm: string | null;
  devolvidoA: string | null;
  devolvidoPor: string | null;
  motivoDaSaida: string | null;
}

/** A piece in the store's hands, for the manager's dashboard. */
export interface EquipamentoNaLoja {
  id: string;
  descricao: string;
  cliente: string;
  chamadoId: string;
  chamadoNumero: string;
  entradaEm: string;
  /** Minutes since it came in. */
  minutosNaLoja: number;
}
