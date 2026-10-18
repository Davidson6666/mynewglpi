// Shape of the step 10 data that seed-portal.ts writes to the credentials file (portalEmpresa).
// Type only, so both the seed (plain Node) and apoio.ts (Playwright) can import it.
export interface DadosPasso10 {
  empresa: string;
  gestorEmail: string;
  comumEmail: string;
  descartavelEmail: string;
  tecnicoEmail: string;
  /** Base32 MFA secret of the technician (team users always have MFA). */
  tecnicoSegredo: string;
  /** FIN-01: in the released unit, with the fake secrets. */
  maquinaId: string;
  /** FILIAL-01: in the hidden unit, never released to the customers. */
  filialMaquinaId: string;
  /** Ticket of the common user on FIN-01. */
  chamadoId: string;
  /** Ticket waiting for the customer; the customer answers it, then the team sees the badge. */
  chamadoRespondeuId: string;
}
