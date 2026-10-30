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

/** The most files one zip may carry, and the most compressed bytes the server adds up before refusing (keeps the zip under 4 GiB). */
export const NFO_ZIP_MAXIMO_ARQUIVOS = 50;
export const NFO_ZIP_LIMITE_COMPACTADO_BYTES = 2 * 1024 * 1024 * 1024;
