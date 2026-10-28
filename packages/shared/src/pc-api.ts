// The portal of a COMPUTER (docs/acesso-pelo-pc.md): what the screens of the shortcut "Abrir chamado" read.

/** Who the session is: the computer, its customer and the names a person may pick when opening a ticket. */
export interface PcEu {
  maquina: { id: string; nome: string };
  cliente: string;
  /** Names listed for this computer (installer and team). Name and sector only: never an e-mail. */
  pessoas: { id: string; nome: string; setor: string | null }[];
}

/** A line of "Chamados deste computador": every ticket about the machine, whoever opened it. */
export interface ChamadoDoPc {
  id: string;
  numero: string;
  titulo: string;
  status: string;
  /** ISO dates. */
  abertoEm: string;
  resolvidoEm: string | null;
  /** Opened by this very computer: only these can be opened in full (comments, confirmation). */
  minha: boolean;
  /** The technician said it is solved and this computer may still confirm or say the problem goes on. */
  aguardandoConfirmacao: boolean;
  prazoConfirmacao: string | null;
}

/** The panel of the team on the machine record: is the portal of this computer on, and when was it last used. */
export interface AcessoPcDaMaquina {
  /** The machine was approved by the team (a machine that waits for approval gets no link). */
  aprovada: boolean;
  /** The machine has an agent: without it nothing keeps the shortcut fresh. */
  comAgente: boolean;
  /** The team has not switched the access off. */
  ligado: boolean;
  desligadoEm: string | null;
  desligadoPor: string | null;
  /** ISO date of the last time a person opened the portal of this computer; null if never. */
  ultimoAcessoEm: string | null;
  /** How many tickets this computer opened itself (the ones with a person's name told on the screen). */
  chamadosAbertos: number;
}
