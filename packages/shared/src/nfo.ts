/** One msinfo32 file (.nfo) kept for a machine. The file itself is only reached through the download route. */
export interface NfoDaMaquina {
  id: string;
  acaoId: string;
  geradoEm: string;
  pedidoPor: string | null;
  tamanhoBytes: number;
  tamanhoCompactadoBytes: number;
}

/** A file in the central list of a customer: the same data plus the machine it came from. */
export interface NfoDoCliente extends NfoDaMaquina {
  maquinaId: string;
  maquinaNome: string;
}
