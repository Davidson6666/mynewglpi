// Shape of the data seed-portal.ts writes for the portal of a computer (docs/acesso-pelo-pc.md). Plain values only, so the seed (plain
// Node) and the specs (Playwright) can both import it.
export interface DadosPc {
  empresa: string;
  /** The computer whose shortcut the spec opens. It has two names listed and one ticket opened by the team. */
  maquinaId: string;
  maquinaNome: string;
  /** A second computer of the same company and unit, with a ticket of its own that the first one must never see. */
  vizinhaNome: string;
  /** A third computer, only for the team panel spec (pc-painel.spec.ts), so that switching it off never touches the other specs. */
  maquinaPainelId: string;
  maquinaPainelNome: string;
  tituloDaEquipe: string;
  tituloDaVizinha: string;
  descricaoSecreta: string;
}
