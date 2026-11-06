import { z } from 'zod';

// Self-update of the agent (stage 5, step 6; docs/etapa-5.md, D7).
// The server never holds the signing key. A release is signed on the David's computer (Ed25519); the server stores the signed
// manifest and the file and offers them; the agent (and, again, the privileged updater) verify the signature against public keys
// that are inside the program. A paused distribution offers nothing.

/**
 * `windows-legado-*` is the legacy agent (David, 2026-11-06): inventory only, for Windows 7 SP1 and Server 2008 R2, in 32 and 64 bits.
 * Each agent receives only the update of its own platform.
 */
export const PLATAFORMAS_AGENTE = [
  'windows-amd64',
  'windows-legado-amd64',
  'windows-legado-386',
] as const;
export type PlataformaAgente = (typeof PLATAFORMAS_AGENTE)[number];
/** The platform of every agent that does not say one (the agents that exist today). */
export const PLATAFORMA_PADRAO: PlataformaAgente = 'windows-amd64';
/** How each platform is called on screen (the team picks one in "Versões do agente"). */
export const ROTULO_PLATAFORMA_AGENTE: Record<PlataformaAgente, string> = {
  'windows-amd64': 'Windows 10/11 e Server 2016 ou mais novo (64 bits)',
  'windows-legado-amd64': 'Windows antigo: Windows 7 e Server 2008 R2 (64 bits)',
  'windows-legado-386': 'Windows antigo: Windows 7 e Server 2008 R2 (32 bits)',
};
/** True for the platforms of the legacy agent. */
export function ehPlataformaLegada(p: PlataformaAgente): boolean {
  return p.startsWith('windows-legado-');
}

/** `X.Y.Z`, numbers only: no pre-release, no build text (the comparison below depends on that). */
export const VERSAO_AGENTE_REGEX =
  /^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$/;

/** -1, 0 or 1; null when either text is not a version of the agent. */
export function compararVersoes(a: string, b: string): -1 | 0 | 1 | null {
  const ma = VERSAO_AGENTE_REGEX.exec(a);
  const mb = VERSAO_AGENTE_REGEX.exec(b);
  if (!ma || !mb) return null;
  for (let i = 1; i <= 3; i++) {
    const x = Number(ma[i]);
    const y = Number(mb[i]);
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** What is signed is this line followed by the manifest text (so a signature made for another use can never pass for this one). */
export const PREFIXO_ASSINATURA_MANIFESTO = 'cybertec-agente-manifesto-v1\n';
/** The biggest agent file accepted (the real one is a few megabytes). */
export const LIMITE_ARQUIVO_AGENTE_BYTES = 64 * 1024 * 1024;
/** How often the agent asks for a new version (plus a random delay), and how long it waits after refusing one. */
export const HORAS_ENTRE_CONSULTAS_ATUALIZACAO = 6;
export const HORAS_ESPERA_APOS_RECUSA = 24;
/** The new program has this long to talk to the server before the updater puts the old one back. */
export const MINUTOS_PARA_SUBIR_APOS_ATUALIZAR = 5;

/** The signed content. Strict: an unknown key makes the manifest invalid. */
export const manifestoAgenteSchema = z
  .object({
    emitidoEm: z.string().datetime(),
    plataforma: z.enum(PLATAFORMAS_AGENTE),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    tamanho: z.number().int().min(1).max(LIMITE_ARQUIVO_AGENTE_BYTES),
    versao: z.string().regex(VERSAO_AGENTE_REGEX),
  })
  .strict();
export type ManifestoAgente = z.infer<typeof manifestoAgenteSchema>;

/** The exact text that is signed: keys in alphabetical order, no spaces. Both ends build it the same way. */
export function manifestoCanonico(m: ManifestoAgente): string {
  return JSON.stringify({
    emitidoEm: m.emitidoEm,
    plataforma: m.plataforma,
    sha256: m.sha256,
    tamanho: m.tamanho,
    versao: m.versao,
  });
}

/** Answer of GET /api/agente/atualizacao when there is a version to offer (204 otherwise). */
export interface OfertaAtualizacao {
  /** The signed text, byte for byte. */
  manifesto: string;
  /** Ed25519 signature of PREFIXO_ASSINATURA_MANIFESTO + manifesto, in base64. */
  assinatura: string;
}

export const consultaAtualizacaoSchema = z
  .object({ plataforma: z.enum(PLATAFORMAS_AGENTE) })
  .strict();
export const arquivoAtualizacaoSchema = z
  .object({ plataforma: z.enum(PLATAFORMAS_AGENTE), versao: z.string().regex(VERSAO_AGENTE_REGEX) })
  .strict();

/** How an update ended, as the agent reports it. */
export const RESULTADOS_ATUALIZACAO = ['aplicada', 'recusada', 'revertida'] as const;
export type ResultadoAtualizacao = (typeof RESULTADOS_ATUALIZACAO)[number];

/** Why, as a code (never a path, an address or any text of the system). */
export const MOTIVOS_ATUALIZACAO = [
  'ok',
  'manifesto_invalido',
  'assinatura_invalida',
  'plataforma_diferente',
  'versao_nao_maior',
  'tamanho_diferente',
  'hash_diferente',
  'download_falhou',
  'preparo_falhou',
  'troca_falhou',
  'nao_subiu_a_tempo',
  'sem_chave_configurada',
  'atualizador_indisponivel',
] as const;
export type MotivoAtualizacao = (typeof MOTIVOS_ATUALIZACAO)[number];

export const ROTULO_MOTIVO_ATUALIZACAO: Record<MotivoAtualizacao, string> = {
  ok: 'Atualizado com sucesso',
  manifesto_invalido: 'O aviso de versão não estava no formato certo',
  assinatura_invalida: 'A assinatura da versão não confere',
  plataforma_diferente: 'A versão era para outro sistema',
  versao_nao_maior: 'A versão oferecida não era mais nova que a instalada',
  tamanho_diferente: 'O tamanho do arquivo não confere',
  hash_diferente: 'A soma de conferência do arquivo não confere',
  download_falhou: 'Não foi possível baixar o arquivo',
  preparo_falhou: 'Não foi possível preparar o arquivo para a troca',
  troca_falhou: 'A troca do programa falhou e o antigo foi mantido',
  nao_subiu_a_tempo: 'O programa novo não falou com o servidor a tempo e o antigo voltou',
  sem_chave_configurada: 'Este programa não tem chave para conferir versões',
  atualizador_indisponivel: 'O componente de atualização não está disponível',
};

export const resultadoAtualizacaoSchema = z
  .object({
    versaoOrigem: z.string().regex(VERSAO_AGENTE_REGEX),
    versaoAlvo: z.string().regex(VERSAO_AGENTE_REGEX),
    resultado: z.enum(RESULTADOS_ATUALIZACAO),
    motivo: z.enum(MOTIVOS_ATUALIZACAO),
  })
  .strict();
export type ResultadoAtualizacaoAgente = z.infer<typeof resultadoAtualizacaoSchema>;

// ---------- The administrator's side: which version is the stable one ----------

export interface VersaoDoAgente {
  id: string;
  plataforma: PlataformaAgente;
  versao: string;
  tamanho: number;
  sha256: string;
  emitidoEm: string;
  publicadoEm: string;
  /** This is the version offered to the agents right now. */
  estavel: boolean;
}

export interface DistribuicaoDoAgente {
  plataforma: PlataformaAgente;
  /** Null = paused: nothing is offered. */
  versaoEstavelId: string | null;
  alteradoEm: string | null;
  versoes: VersaoDoAgente[];
  /** How the attempts of the last 30 days ended (totals only, no machine names). */
  ultimosResultados: {
    resultado: ResultadoAtualizacao;
    motivo: MotivoAtualizacao;
    total: number;
  }[];
}

export const definirEstavelSchema = z
  .object({
    versaoId: z.string().uuid('Escolha uma das versões da lista.').nullable(),
    motivo: z
      .string()
      .trim()
      .min(3, 'Explique o motivo em poucas palavras (pelo menos 3 letras).')
      .max(300, 'O motivo pode ter no máximo 300 letras.'),
  })
  .strict();
export type DefinirEstavel = z.infer<typeof definirEstavelSchema>;
