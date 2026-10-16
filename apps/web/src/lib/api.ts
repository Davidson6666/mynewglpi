import type { ErroApi } from '@glpi/shared';

/** Error carrying the API's pt-BR message, safe to display as-is. */
export class ErroDaApi extends Error {
  constructor(
    readonly status: number,
    readonly mensagem: string,
    readonly campos: Record<string, string> = {},
    /** Whole error body, for extra fields (e.g. machines blocking a deactivation). */
    readonly dados: Record<string, unknown> = {},
  ) {
    super(mensagem);
  }
}

const MSG_REDE = 'Não foi possível falar com o servidor. Confira sua conexão e tente de novo.';

export async function api<T>(
  caminho: string,
  opcoes: { metodo?: string; corpo?: unknown } = {},
): Promise<T> {
  let r: Response;
  try {
    r = await fetch(caminho, {
      method: opcoes.metodo ?? (opcoes.corpo === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin',
      headers: opcoes.corpo === undefined ? {} : { 'content-type': 'application/json' },
      body: opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo),
    });
  } catch {
    throw new ErroDaApi(0, MSG_REDE);
  }
  if (r.status === 204) return undefined as T;
  const dados: unknown = await r.json().catch(() => null);
  if (!r.ok) {
    const e = (dados ?? {}) as Partial<ErroApi>;
    throw new ErroDaApi(
      r.status,
      e.mensagem ?? MSG_REDE,
      e.campos ?? {},
      (dados ?? {}) as Record<string, unknown>,
    );
  }
  return dados as T;
}

export function mensagemDeErro(e: unknown): string {
  return e instanceof ErroDaApi ? e.mensagem : 'Algo deu errado. Tente de novo.';
}
