// Shape of the data seed-portal.ts writes for the collection agent's screens (stage 5, step 1).
// Plain values only, so the seed (plain Node) and the specs (Playwright) can both import it.
export interface DadosAgente {
  empresa: string;
  maquinaId: string;
  maquinaNome: string;
  /** A second machine, only for the step 3 specs (agente-passo3.spec.ts), so that they do not change the state the agente.spec.ts specs expect. */
  maquinaPasso3Id: string;
  maquinaPasso3Nome: string;
  /** A customer user of the company: sees only Online/Offline. */
  clienteEmail: string;
}
