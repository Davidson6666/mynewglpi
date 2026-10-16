import { and, desc, eq, gt, lt } from 'drizzle-orm';
import type { Config } from '../config.js';
import type { Db, Tx } from '../db/cliente.js';
import { tentativasLogin } from '../db/schema.js';

const MINUTO = 60_000;

/**
 * Lockout rule: N failures within the window lock the key (e-mail or IP) until
 * `bloqueio` minutes after the last counted failure. Attempts made while locked are not
 * recorded, so an attacker cannot extend the lock indefinitely.
 *
 * Locking by e-mail lets anyone lock a victim out on purpose. Mitigation (approved):
 * password recovery keeps working while locked, and the message stays generic.
 */
async function chaveBloqueada(
  tx: Tx | Db,
  config: Config,
  filtro: ReturnType<typeof eq>,
  limite: number,
): Promise<boolean> {
  const horizonte = new Date(
    Date.now() - (config.LOGIN_JANELA_MIN + config.LOGIN_BLOQUEIO_MIN) * MINUTO,
  );
  const falhas = await tx
    .select({ em: tentativasLogin.ocorridaEm })
    .from(tentativasLogin)
    .where(and(filtro, gt(tentativasLogin.ocorridaEm, horizonte)))
    .orderBy(desc(tentativasLogin.ocorridaEm))
    .limit(limite);
  const maisRecente = falhas[0]?.em.getTime();
  const enesima = falhas[limite - 1]?.em.getTime();
  if (maisRecente === undefined || enesima === undefined) return false;
  return (
    maisRecente - enesima <= config.LOGIN_JANELA_MIN * MINUTO &&
    Date.now() < maisRecente + config.LOGIN_BLOQUEIO_MIN * MINUTO
  );
}

export async function motivoBloqueio(
  tx: Tx | Db,
  config: Config,
  email: string,
  ip: string,
): Promise<'bloqueio_email' | 'bloqueio_ip' | null> {
  if (
    await chaveBloqueada(
      tx,
      config,
      eq(tentativasLogin.email, email),
      config.LOGIN_FALHAS_POR_EMAIL,
    )
  ) {
    return 'bloqueio_email';
  }
  if (await chaveBloqueada(tx, config, eq(tentativasLogin.ip, ip), config.LOGIN_FALHAS_POR_IP)) {
    return 'bloqueio_ip';
  }
  return null;
}

export async function registrarFalha(tx: Tx, email: string, ip: string): Promise<void> {
  await tx.insert(tentativasLogin).values({ email, ip });
}

export async function limparFalhas(tx: Tx, email: string): Promise<void> {
  await tx.delete(tentativasLogin).where(eq(tentativasLogin.email, email));
}

/** Retention: failed attempts hold personal data (e-mail, IP). Deletes rows older than the limit. */
export async function apagarTentativasAntigas(db: Db, config: Config): Promise<number> {
  const limite = new Date(Date.now() - config.TENTATIVAS_LOGIN_RETENCAO_DIAS * 24 * 60 * MINUTO);
  const r = await db
    .delete(tentativasLogin)
    .where(lt(tentativasLogin.ocorridaEm, limite))
    .returning({
      id: tentativasLogin.id,
    });
  return r.length;
}
