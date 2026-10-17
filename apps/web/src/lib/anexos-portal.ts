import { ErroDaApi } from './api';

// Attachments in the customer portal (docs/etapa-4.md, step 8). The API takes one file per
// request, so the form sends them one by one. Errors keep the API's own pt-BR message.

const MSG_REDE_ANEXO = 'Não foi possível enviar o arquivo. Verifique sua conexão e tente de novo.';

/** POST multipart with the file in the 'arquivo' field. The browser sets the boundary. */
export async function enviarAnexoChamado(chamadoId: string, arquivo: File): Promise<void> {
  const corpo = new FormData();
  corpo.append('arquivo', arquivo, arquivo.name);
  let r: Response;
  try {
    r = await fetch(`/api/chamados/${chamadoId}/anexos`, {
      method: 'POST',
      credentials: 'same-origin',
      body: corpo,
    });
  } catch {
    throw new ErroDaApi(0, MSG_REDE_ANEXO);
  }
  if (r.ok) return;
  const dados = (await r.json().catch(() => null)) as {
    mensagem?: unknown;
    campos?: unknown;
  } | null;
  const mensagem = typeof dados?.mensagem === 'string' ? dados.mensagem : MSG_REDE_ANEXO;
  throw new ErroDaApi(r.status, mensagem);
}

/** "512 KB", "3,2 MB". Brazilian decimal comma. */
export function formatarTamanho(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1).replace('.', ',')} MB`;
}

/** Customer words for the three situations the API sends (never the block reason). */
export const TEXTO_SITUACAO_ANEXO = {
  verificando: 'Em verificação',
  disponivel: 'Disponível',
  indisponivel: 'Indisponível',
} as const;
