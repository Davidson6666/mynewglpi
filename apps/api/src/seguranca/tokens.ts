import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/** 256-bit random token, URL-safe. Only its hash is stored. */
export function gerarToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * SHA-256 is enough here: tokens are 256-bit random values, so there is nothing to
 * brute-force and a slow hash would only add latency to every request.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// ---------- AES-256-GCM for secrets at rest (usuarios.mfa_segredo) ----------

export function cifrar(texto: string, chaveBase64url: string): string {
  const chave = Buffer.from(chaveBase64url, 'base64url');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chave, iv);
  const corpo = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return `v1.${Buffer.concat([iv, c.getAuthTag(), corpo]).toString('base64url')}`;
}

export function decifrar(cifrado: string, chaveBase64url: string): string {
  const [versao, dados] = cifrado.split('.');
  if (versao !== 'v1' || !dados) throw new Error('Unknown ciphertext format');
  const bruto = Buffer.from(dados, 'base64url');
  const d = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(chaveBase64url, 'base64url'),
    bruto.subarray(0, 12),
  );
  d.setAuthTag(bruto.subarray(12, 28));
  return Buffer.concat([d.update(bruto.subarray(28)), d.final()]).toString('utf8');
}

// ---------- Signed short-lived challenge (between password and MFA steps) ----------

export interface Desafio {
  usuarioId: string;
  etapa: 'mfa' | 'mfa_cadastro';
  expiraEm: number;
}

function assinar(dados: string, segredo: string): string {
  return createHmac('sha256', Buffer.from(segredo, 'base64url')).update(dados).digest('base64url');
}

export function criarDesafio(d: Desafio, segredo: string): string {
  const dados = Buffer.from(JSON.stringify(d)).toString('base64url');
  return `${dados}.${assinar(dados, segredo)}`;
}

export function lerDesafio(valor: string | undefined, segredo: string): Desafio | null {
  if (!valor) return null;
  const [dados, assinatura] = valor.split('.');
  if (!dados || !assinatura) return null;
  const esperada = Buffer.from(assinar(dados, segredo));
  const recebida = Buffer.from(assinatura);
  if (esperada.length !== recebida.length || !timingSafeEqual(esperada, recebida)) return null;
  try {
    const d = JSON.parse(Buffer.from(dados, 'base64url').toString('utf8')) as Desafio;
    return d.expiraEm > Date.now() ? d : null;
  } catch {
    return null;
  }
}
