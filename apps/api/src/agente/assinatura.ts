// Stage 5, step 6: signing and checking a release of the agent (docs/etapa-5.md, D7). Used by the three tools that run on the
// David's computer (keys, signing, publishing) and by the tests. The server application does NOT use this file: it never holds a
// key and never decides whether a signature is good, it only stores and offers what was published. The agent (Go) and the
// privileged updater check the signature again against public keys that are inside the program.
import {
  PREFIXO_ASSINATURA_MANIFESTO,
  manifestoAgenteSchema,
  manifestoCanonico,
  PLATAFORMAS_AGENTE,
  PLATAFORMA_PADRAO,
  type ManifestoAgente,
  type PlataformaAgente,
} from '@glpi/shared';
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto';

/** DER prefix of an Ed25519 public key (SPKI); the raw key is the 32 bytes that follow it. */
const PREFIXO_SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');

export interface ParDeChaves {
  /** PKCS#8 PEM. Never leaves the David's computer, never goes into the repository. */
  privadaPem: string;
  /** The 32 raw bytes in base64: the format that goes inside the agent. */
  publicaBase64: string;
}

export function gerarParDeChaves(): ParDeChaves {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    privadaPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicaBase64: publicaBase64(publicKey),
  };
}

export function publicaBase64(chave: KeyObject): string {
  return chave
    .export({ type: 'spki', format: 'der' })
    .subarray(PREFIXO_SPKI_ED25519.length)
    .toString('base64');
}

export function publicaDaPrivada(privadaPem: string): string {
  return publicaBase64(createPublicKey(createPrivateKey(privadaPem)));
}

function chavePublica(base64: string): KeyObject {
  const raw = Buffer.from(base64, 'base64');
  if (raw.length !== 32) throw new Error('chave pública inválida: precisa ter 32 bytes');
  return createPublicKey({
    key: Buffer.concat([PREFIXO_SPKI_ED25519, raw]),
    format: 'der',
    type: 'spki',
  });
}

/** The platform asked for on the command line of the signing tool (`--plataforma`); none means the regular agent. */
export function plataformaDeArgumento(valor: string | undefined): PlataformaAgente {
  if (valor === undefined) return PLATAFORMA_PADRAO;
  const achada = PLATAFORMAS_AGENTE.find((p) => p === valor);
  if (!achada)
    throw new Error(
      `Plataforma desconhecida "${valor}". Use uma destas: ${PLATAFORMAS_AGENTE.join(', ')}.`,
    );
  return achada;
}

export interface Assinado {
  /** The signed text, byte for byte. */
  manifesto: string;
  /** Ed25519 over PREFIXO_ASSINATURA_MANIFESTO + manifesto, in base64. */
  assinatura: string;
}

/** Builds the manifest of a file and signs it. */
export function assinarArquivo(
  conteudo: Buffer,
  versao: string,
  privadaPem: string,
  agora: Date = new Date(),
  plataforma: PlataformaAgente = 'windows-amd64',
): Assinado {
  const m: ManifestoAgente = manifestoAgenteSchema.parse({
    emitidoEm: agora.toISOString(),
    plataforma,
    sha256: createHash('sha256').update(conteudo).digest('hex'),
    tamanho: conteudo.length,
    versao,
  });
  const manifesto = manifestoCanonico(m);
  const assinatura = sign(
    null,
    Buffer.from(PREFIXO_ASSINATURA_MANIFESTO + manifesto, 'utf8'),
    createPrivateKey(privadaPem),
  ).toString('base64');
  return { manifesto, assinatura };
}

export type ErroDeVerificacao =
  'manifesto_invalido' | 'assinatura_invalida' | 'tamanho_diferente' | 'hash_diferente';

/** Checks everything the publishing tool must check before it stores a release. Returns the manifest, or the reason. */
export function verificarPublicacao(
  entrada: Assinado,
  conteudo: Buffer,
  chavesPublicas: string[],
): { ok: true; manifesto: ManifestoAgente } | { ok: false; motivo: ErroDeVerificacao } {
  let objeto: unknown;
  try {
    objeto = JSON.parse(entrada.manifesto);
  } catch {
    return { ok: false, motivo: 'manifesto_invalido' };
  }
  const analisado = manifestoAgenteSchema.safeParse(objeto);
  // The text must be exactly the canonical one: the agent checks the signature over these bytes.
  if (!analisado.success || manifestoCanonico(analisado.data) !== entrada.manifesto) {
    return { ok: false, motivo: 'manifesto_invalido' };
  }
  const dados = Buffer.from(PREFIXO_ASSINATURA_MANIFESTO + entrada.manifesto, 'utf8');
  const assinatura = Buffer.from(entrada.assinatura, 'base64');
  const assinadoPorAlguma = chavesPublicas.some((c) => {
    try {
      return verify(null, dados, chavePublica(c), assinatura);
    } catch {
      return false;
    }
  });
  if (!assinadoPorAlguma) return { ok: false, motivo: 'assinatura_invalida' };
  if (conteudo.length !== analisado.data.tamanho) return { ok: false, motivo: 'tamanho_diferente' };
  if (createHash('sha256').update(conteudo).digest('hex') !== analisado.data.sha256) {
    return { ok: false, motivo: 'hash_diferente' };
  }
  return { ok: true, manifesto: analisado.data };
}
