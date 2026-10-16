import { Secret, TOTP } from 'otpauth';

const EMISSOR = 'Cybertec Chamados';

export function gerarSegredoMfa(): string {
  return new Secret({ size: 20 }).base32;
}

function totp(segredoBase32: string, email: string): TOTP {
  return new TOTP({
    issuer: EMISSOR,
    label: email,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(segredoBase32),
  });
}

export function urlOtpauth(segredoBase32: string, email: string): string {
  return totp(segredoBase32, email).toString();
}

/** Accepts the current code and one step before/after (clock drift). */
export function verificarCodigoMfa(segredoBase32: string, email: string, codigo: string): boolean {
  return totp(segredoBase32, email).validate({ token: codigo, window: 1 }) !== null;
}

/** Test helper: current valid code. */
export function codigoMfaAtual(segredoBase32: string, email: string): string {
  return totp(segredoBase32, email).generate();
}
