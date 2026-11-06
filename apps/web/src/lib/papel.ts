import type { PapelDeParede } from '@glpi/shared';
import { ErroDaApi } from './api';

// The wallpaper picture (David, 2026-11-06): sent once to the customer, then used by the action. Errors keep the API's own pt-BR message.

const MSG_REDE_PAPEL = 'Não foi possível enviar a imagem. Verifique sua conexão e tente de novo.';

/** POST multipart with the picture; the browser sets the boundary. The server checks the type by the content, cleans and shrinks it. */
export async function enviarPapelDeParede(
  clienteId: string,
  arquivo: File,
): Promise<PapelDeParede> {
  const corpo = new FormData();
  corpo.append('imagem', arquivo, arquivo.name);
  let r: Response;
  try {
    r = await fetch(`/api/clientes/${clienteId}/papeis-de-parede`, {
      method: 'POST',
      credentials: 'same-origin',
      body: corpo,
    });
  } catch {
    throw new ErroDaApi(0, MSG_REDE_PAPEL);
  }
  const dados: unknown = await r.json().catch(() => null);
  if (!r.ok) {
    const mensagem =
      typeof (dados as { mensagem?: unknown } | null)?.mensagem === 'string'
        ? (dados as { mensagem: string }).mensagem
        : MSG_REDE_PAPEL;
    throw new ErroDaApi(r.status, mensagem);
  }
  return dados as PapelDeParede;
}

/**
 * A small preview of the chosen picture as a data address (the page only allows images from itself and from data:, never from blob:). Drawn
 * on a canvas at most 640 px wide, so a 10 MB photo does not become a 13 MB string. Null when the browser cannot open the file.
 */
export async function previaDaImagem(arquivo: File): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(arquivo);
    const escala = Math.min(1, 640 / bitmap.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * escala));
    canvas.height = Math.max(1, Math.round(bitmap.height * escala));
    const contexto = canvas.getContext('2d');
    if (!contexto) return null;
    contexto.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', 0.8);
  } catch {
    return null;
  }
}
