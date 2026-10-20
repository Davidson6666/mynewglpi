// Shape of the data seed-portal.ts writes for the collection agent's screens (stage 5, step 1).
// Plain values only, so the seed (plain Node) and the specs (Playwright) can both import it.
export interface DadosAgente {
  empresa: string;
  maquinaId: string;
  maquinaNome: string;
  /** A customer user of the company: sees only Online/Offline. */
  clienteEmail: string;
}
