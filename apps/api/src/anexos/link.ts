// Temporary download links (docs/etapa-4.md, criterion 11). A link is only a signed claim:
// "this session may ask for this attachment until this time". It never grants access by
// itself. Every download request re-checks the session, the customer, the unit and the
// ticket in the database (RLS), so a link copied to another person fails because of the
// session, not only because of the time.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const VALIDADE_LINK_MS = 5 * 60_000;

interface Carga {
  /** attachment id */
  a: string;
  /** user id */
  u: string;
  /** login session id */
  s: string;
  /** expiry, epoch ms */
  e: number;
}

export interface LinkDados {
  anexoId: string;
  usuarioId: string;
  sessaoId: string;
  expiraEm: number;
}

function assinar(corpo: string, segredo: Buffer): string {
  return createHmac('sha256', segredo).update(corpo).digest('base64url');
}

export function gerarLink(
  d: Omit<LinkDados, 'expiraEm'>,
  segredo: Buffer,
  agora = Date.now(),
): { token: string; expiraEm: Date } {
  const expiraEm = agora + VALIDADE_LINK_MS;
  const carga: Carga = { a: d.anexoId, u: d.usuarioId, s: d.sessaoId, e: expiraEm };
  const corpo = Buffer.from(JSON.stringify(carga)).toString('base64url');
  return { token: `${corpo}.${assinar(corpo, segredo)}`, expiraEm: new Date(expiraEm) };
}

/** Returns the claim, or null when the token is malformed, forged or expired. */
export function lerLink(token: string, segredo: Buffer, agora = Date.now()): LinkDados | null {
  const [corpo, assinatura, resto] = token.split('.');
  if (!corpo || !assinatura || resto !== undefined) return null;
  const esperada = Buffer.from(assinar(corpo, segredo));
  const recebida = Buffer.from(assinatura);
  if (esperada.length !== recebida.length || !timingSafeEqual(esperada, recebida)) return null;
  let carga: Partial<Carga>;
  try {
    carga = JSON.parse(Buffer.from(corpo, 'base64url').toString()) as Partial<Carga>;
  } catch {
    return null;
  }
  if (
    typeof carga.a !== 'string' ||
    typeof carga.u !== 'string' ||
    typeof carga.s !== 'string' ||
    typeof carga.e !== 'number'
  ) {
    return null;
  }
  if (agora >= carga.e) return null;
  return { anexoId: carga.a, usuarioId: carga.u, sessaoId: carga.s, expiraEm: carga.e };
}
