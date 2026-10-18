// Shape of the step 11 data that seed-portal.ts writes to the credentials file (portalAvisos).
// Type only, so both the seed (plain Node) and apoio.ts (Playwright) can import it.
export interface DadosPasso11 {
  /** Company A: three unread notices for its user. */
  empresaA: string;
  emailA: string;
  /** Company B: another customer, one unread notice, never sees A's notices. */
  empresaB: string;
  emailB: string;
  /** A ticket of A with two status notices ("em atendimento", "aguardando peça"). */
  chamadoStatusId: string;
  /** A ticket of A with one public team reply notice (an internal note adds none). */
  chamadoComentarioId: string;
  /** A ticket of B with one status notice. */
  chamadoBId: string;
  /** Numbers (e.g. CODIGO-12) of A's two tickets: never shown to company B. */
  numerosA: { status: string; comentario: string };
  /** Titles of A's two tickets: never shown to company B. */
  titulosA: { status: string; comentario: string };
}
