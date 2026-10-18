import type { FastifyRequest } from 'fastify';
import { emailContaDesativada } from './modelos.js';

/**
 * Tells a person their access was removed. Called after the change is saved; a mail failure never
 * undoes the deactivation (the account is already inactive and its sessions revoked) and is logged
 * by type only (SMTP errors can carry the address).
 */
export async function avisarContaDesativada(req: FastifyRequest, para: string): Promise<void> {
  try {
    await req.server.deps.mailer.enviar(emailContaDesativada(para));
  } catch (err) {
    req.log.error({ err: { tipo: (err as Error).name } }, 'account deactivated e-mail failed');
  }
}
