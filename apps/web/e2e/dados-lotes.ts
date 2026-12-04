// Shape of the data seed-portal.ts writes for the tweak batch screen (2026-12-04). Plain values only, so the seed (plain Node) and the
// specs (Playwright) can both import it.
export interface DadosLotes {
  empresa: string;
  /** Three machines that can take a remote action (agent talking, remote actions on), so a batch lets all of them in. */
  maquinas: string[];
}
