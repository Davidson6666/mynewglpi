import { z } from 'zod';
import { PLATAFORMAS_AGENTE, type PlataformaAgente } from './agente-atualizacao.js';

// The pilot release of the agent (docs/superpowers/specs/2026-12-03-liberacao-em-etapas-design.md): a published version offered only to
// chosen customers and machines, paused by itself when the machines that updated go silent.

export const ESTADOS_PILOTO = ['ativo', 'pausado', 'encerrado', 'promovido'] as const;
export type EstadoPiloto = (typeof ESTADOS_PILOTO)[number];

export const MAX_ALVOS_PILOTO = 200;

/** `maquinaId` null = the whole customer (also the machines it gets later). */
export const alvoPilotoSchema = z
  .object({ clienteId: z.string().uuid(), maquinaId: z.string().uuid().nullable() })
  .strict();

const motivo = z
  .string()
  .trim()
  .min(3, 'Explique o motivo em poucas palavras (pelo menos 3 letras).')
  .max(300, 'O motivo pode ter no máximo 300 letras.');

export const criarPilotoSchema = z
  .object({
    plataforma: z.enum(PLATAFORMAS_AGENTE),
    versaoId: z.string().uuid('Escolha uma das versões da lista.'),
    alvos: z
      .array(alvoPilotoSchema)
      .min(1, 'Escolha pelo menos um cliente ou uma máquina.')
      .max(MAX_ALVOS_PILOTO, `Escolha no máximo ${MAX_ALVOS_PILOTO} clientes e máquinas.`),
    motivo,
  })
  .strict();
export type CriarPiloto = z.infer<typeof criarPilotoSchema>;

export const motivoPilotoSchema = z.object({ motivo }).strict();
export type MotivoPiloto = z.infer<typeof motivoPilotoSchema>;

export interface PilotoDoAgente {
  id: string;
  plataforma: PlataformaAgente;
  versaoId: string;
  versao: string;
  estado: EstadoPiloto;
  motivo: string | null;
  criadoEm: string;
  /** Only updates made after this moment count for the automatic pause (creation or the last resume). */
  medirDesde: string;
  alvos: { clienteId: string; clienteNome: string; maquinaId: string | null; maquinaNome: string | null }[];
  andamento: { maquinas: number; atualizaram: number; online: number; semSinal: number };
}

/** The Telegram notice of an automatic pause: platform, version and counts only (never a machine or a customer name). */
export function textoDaPausa(
  p: { tipo: 'piloto' | 'estavel'; plataforma: string; versao: string; atualizaram: number; semSinal: number },
  appUrl: string,
): string {
  const quem = p.tipo === 'piloto' ? 'piloto' : 'estável';
  return `Liberação do agente pausada: ${quem} ${p.versao} (${p.plataforma}): ${p.semSinal} de ${p.atualizaram} máquinas que atualizaram ficaram sem sinal.\n${appUrl}/configuracoes/agente`;
}
