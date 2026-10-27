import { z } from 'zod';

// QR code of a machine (stage 6, docs/etapa-6.md "QR code por máquina"; D7). The code holds ONE address and nothing else:
//   <portal address>/m/<token>
// The token is a random value that stands for the machine and can be replaced (an old printed code then stops working). It is not
// the machine's id and carries no datum of the machine, the customer, the network or the serial. Scanning it leads to the login;
// after login the person lands on the machine only if they may see it.

export const TAMANHO_TOKEN_QR = 22;
export const FORMATO_TOKEN_QR = /^[A-Za-z0-9_-]{22}$/;
export const CAMINHO_DO_QR = '/m/';

export const tokenQrParamSchema = z
  .object({ token: z.string().regex(FORMATO_TOKEN_QR, 'Código inválido.') })
  .strict();

/** The text a QR code carries for a token, from the public address of the system (no trailing slash needed). */
export function urlDoQr(enderecoDoSistema: string, token: string): string {
  return `${enderecoDoSistema.replace(/\/+$/, '')}${CAMINHO_DO_QR}${token}`;
}

export interface QrDaMaquina {
  /** The whole text of the code: the only thing that goes in the printed label. */
  url: string;
  /** 1 on the first generation, +1 each time the code is replaced. */
  versao: number;
  geradoEm: string;
}

/** What scanning leads to once the person is signed in. */
export interface DestinoDoQr {
  maquinaId: string;
  /** Where the screen of that machine is for this person: the team's record or the customer's page. */
  area: 'equipe' | 'portal';
}
