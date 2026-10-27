import type { ErroApi } from '@glpi/shared';
import { ErroDaApi } from './api';

const MSG_REDE = 'Não foi possível falar com o servidor. Confira sua conexão e tente de novo.';

/** The file name the server suggests ("attachment; filename=\"...\""), or a fallback. */
export function nomeDoArquivo(cabecalho: string | null, padrao: string): string {
  const m = cabecalho?.match(/filename="([^"/\\]+)"/);
  return m?.[1] ?? padrao;
}

/**
 * Asks for a file with a POST and hands it to the browser to save. The server's pt-BR message is kept when it refuses. Nothing is
 * kept in the page: the file goes straight from the answer to the download.
 */
export async function baixarArquivo(
  caminho: string,
  corpo: unknown,
  nomePadrao: string,
): Promise<string> {
  let r: Response;
  try {
    r = await fetch(caminho, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(corpo),
    });
  } catch {
    throw new ErroDaApi(0, MSG_REDE);
  }
  if (!r.ok) {
    const dados = (await r.json().catch(() => null)) as Partial<ErroApi> | null;
    throw new ErroDaApi(r.status, dados?.mensagem ?? MSG_REDE, dados?.campos ?? {});
  }
  const nome = nomeDoArquivo(r.headers.get('content-disposition'), nomePadrao);
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return nome;
}
