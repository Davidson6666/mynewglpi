import argon2 from 'argon2';

// Argon2id with the OWASP minimum recommended parameters (approved in docs/etapa-1.md):
// m = 19 MiB, t = 2 iterations, p = 1.
export const PARAMETROS_ARGON2 = {
  type: argon2.argon2id,
  memoryCost: 19 * 1024, // KiB
  timeCost: 2,
  parallelism: 1,
} as const;

export function gerarHashSenha(senha: string): Promise<string> {
  return argon2.hash(senha, PARAMETROS_ARGON2);
}

// Verified when the e-mail does not exist, so response time does not reveal it.
let hashFicticio: Promise<string> | undefined;

export async function verificarSenha(hash: string | null, senha: string): Promise<boolean> {
  if (hash === null) {
    hashFicticio ??= gerarHashSenha('senha-ficticia-para-tempo-constante');
    await argon2.verify(await hashFicticio, senha);
    return false;
  }
  try {
    return await argon2.verify(hash, senha);
  } catch {
    return false;
  }
}
