// A signing key made ONLY for the browser tests (2026-11-05): derived from a fixed seed so that the test server (playwright.config.ts,
// AGENTE_CHAVES_PUBLICAS) and the test that signs a release agree on it in every process. It is not a production key and is trusted
// by nothing but the test server: the agent trusts only the keys inside its program (apps/agente/internal/atualizacao/chaves.go).
import { createHash, createPrivateKey, createPublicKey, sign, type KeyObject } from 'node:crypto';
import { PREFIXO_ASSINATURA_MANIFESTO, manifestoCanonico } from '@glpi/shared';

const SEMENTE = createHash('sha256')
  .update('cybertec-e2e-chave-de-teste-nao-usar-em-producao')
  .digest();
const PREFIXO_PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');

function privada(): KeyObject {
  return createPrivateKey({
    key: Buffer.concat([PREFIXO_PKCS8_ED25519, SEMENTE]),
    format: 'der',
    type: 'pkcs8',
  });
}

/** The public key in the base64 form the server reads (32 raw bytes). */
export function publicaDeTesteE2E(): string {
  const der = createPublicKey(privada()).export({ type: 'spki', format: 'der' });
  return der.subarray(der.length - 32).toString('base64');
}

/** Signs a program the way `pnpm agente:assinar` does: the canonical manifest and the Ed25519 signature over prefix + manifest. */
export function assinarParaTesteE2E(
  conteudo: Buffer,
  versao: string,
): { manifesto: string; assinatura: string } {
  const manifesto = manifestoCanonico({
    emitidoEm: new Date().toISOString(),
    plataforma: 'windows-amd64',
    sha256: createHash('sha256').update(conteudo).digest('hex'),
    tamanho: conteudo.length,
    versao,
  });
  const assinatura = sign(
    null,
    Buffer.from(PREFIXO_ASSINATURA_MANIFESTO + manifesto, 'utf8'),
    privada(),
  ).toString('base64');
  return { manifesto, assinatura };
}
