// Shape of the data seed-portal.ts writes for "who uses each computer" (stage 5, step 9). Plain values only, so the seed (plain Node)
// and the specs (Playwright) can both import it.
export interface DadosPessoas {
  empresa: string;
  /** The computer the specs link to the customer account. */
  maquinaMinhaId: string;
  maquinaMinhaNome: string;
  /** Another computer of the same company, which stays unlinked. */
  maquinaOutraId: string;
  maquinaOutraNome: string;
  /** The customer account the team links the name to. */
  clienteEmail: string;
}
