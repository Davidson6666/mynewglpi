// Shape of the step 13 data that seed-portal.ts writes to the credentials file (portalLgpd), and the
// fake values the seed and the specs share. Plain values only, so both the seed (plain Node) and
// apoio.ts / lgpd.spec.ts (Playwright) can import it.

/** Fake IP written on the audit rows the "Acessos" panel must never show. */
export const IP_PASSO_13 = '203.0.113.9';
/** Text of the team's internal comment on the copy person's ticket (never in a copy). */
export const NOTA_INTERNA_PASSO_13 = 'NOTA-INTERNA-DA-EQUIPE-PASSO-13';
/** Fake secret in the colleague's ticket: it must never appear in anyone else's copy. */
export const SEGREDO_CHAMADO_COLEGA = 'CHAMADO-SECRETO-DO-COLEGA';
/** Fake secret in the copy person's tickets. */
export const SEGREDO_CHAMADO_COPIA = 'CHAMADO-DA-PESSOA-DA-COPIA';
/** Fake AnyDesk id of the copy person's machine: a copy must never contain it. */
export const ANYDESK_PASSO_13 = 'ANYDESK-P13-SEGREDO';

export interface PessoaPasso13 {
  nome: string;
  email: string;
}

/** One company per project name (celular, desktop), like the other steps. */
export interface DadosPasso13 {
  empresa: string;
  /** Customer manager: sees the "Acessos" panel, never the requests of the others. */
  gestor: PessoaPasso13;
  /** Asks for a copy of the data (test: copy flow). */
  copia: PessoaPasso13;
  /** Asks for the deletion, which the team approves (test: deletion flow). */
  exclusao: PessoaPasso13;
  /** Asks for the deletion, which the team refuses (test: refusal flow). */
  recusa: PessoaPasso13;
  /** Plain colleague, with the secret ticket. */
  colega: PessoaPasso13;
  /** User of ANOTHER company: never shown to this company. */
  outra: PessoaPasso13;
  /** Name of the other company. */
  outraEmpresa: string;
  /** Title of one of the copy person's tickets (it must be in their copy). */
  tituloChamadoCopia: string;
  /** Customer of its own company, used only by the 'Abrir chamado' conflict test (step 13). */
  abertura409: PessoaPasso13;
  /** Customer that already opened 20 tickets in the last hour (test of the hourly limit, criterion 19). */
  limite20: PessoaPasso13;
}
