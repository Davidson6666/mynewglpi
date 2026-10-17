// Malware scanner. Only the fake scanner exists until David chooses the real one
// (docs/etapa-4.md). Without a scanner, attachment upload stays off (config.ts).

export type ResultadoScanner = { limpo: true } | { limpo: false; motivo: string };

export interface Scanner {
  verificar(arquivo: Buffer): Promise<ResultadoScanner>;
}

// The EICAR test string is the industry-standard harmless "virus" every antivirus detects.
// Built at runtime so no versioned file contains it (local antivirus would quarantine it).
export const EICAR = [
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$',
  'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!',
  '$H+H*',
].join('');

/**
 * Test double: blocks any file containing the EICAR test string, approves everything else.
 * Never accepted in production (config.ts).
 */
export const scannerFalso: Scanner = {
  verificar(arquivo) {
    return Promise.resolve(
      arquivo.includes(EICAR) ? { limpo: false, motivo: 'Eicar-Test-Signature' } : { limpo: true },
    );
  },
};
