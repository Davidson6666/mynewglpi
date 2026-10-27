import { z } from 'zod';

// Who uses each computer (stage 5, step 9, parts 2 and 3; docs/etapa-5.md "Passo 9"). The installer asks "Quem usa este computador?"
// (name and sector, up to 5); the team may add, link a name to a portal account of the same customer, and remove. The portal shows a
// customer user first the machines linked to their own account, and WARNS (never blocks) when they pick the machine of someone else.

export const MAX_PESSOAS_NO_INSTALADOR = 5;
export const MAX_PESSOAS_POR_MAQUINA = 10;

/** Free text typed by a person: control characters are dropped and the ends trimmed. */
const textoLivre = (min: number, max: number, rotulo: string) =>
  z
    .string()
    .transform((v) => v.replace(/\p{Cc}/gu, '').trim())
    .pipe(
      z
        .string()
        .min(min, `${rotulo}: escreva pelo menos ${min} ${min === 1 ? 'letra' : 'letras'}.`)
        .max(max, `${rotulo}: no máximo ${max} letras.`),
    );

export const pessoaDaMaquinaEntradaSchema = z
  .object({
    nome: textoLivre(2, 80, 'Nome'),
    setor: z
      .union([textoLivre(1, 60, 'Setor'), z.literal('').transform(() => undefined)])
      .optional(),
  })
  .strict();
export type PessoaDaMaquinaEntrada = z.infer<typeof pessoaDaMaquinaEntradaSchema>;

/** The installer's list. An empty list is allowed (the person pressed Enter to skip). */
export const informarPessoasSchema = z
  .object({
    pessoas: z
      .array(pessoaDaMaquinaEntradaSchema)
      .max(
        MAX_PESSOAS_NO_INSTALADOR,
        `Informe no máximo ${MAX_PESSOAS_NO_INSTALADOR} pessoas por vez.`,
      ),
  })
  .strict();

export const ligarPessoaSchema = z.object({ usuarioId: z.uuid().nullable() }).strict();

export const idPessoaParamSchema = z.object({ id: z.uuid(), pessoaId: z.uuid() }).strict();

/** A name of the list, as the team sees it. */
export interface PessoaDaMaquina {
  id: string;
  nome: string;
  setor: string | null;
  informadoPor: 'instalador' | 'equipe';
  /** The portal account this name was linked to; null while nobody linked it. */
  usuarioId: string | null;
  usuarioNome: string | null;
}

/** A customer account of the portal that a name may be linked to. */
export interface ContaDoCliente {
  id: string;
  nome: string;
  email: string;
}

export interface PessoasDaMaquina {
  pessoas: PessoaDaMaquina[];
  contas: ContaDoCliente[];
}
