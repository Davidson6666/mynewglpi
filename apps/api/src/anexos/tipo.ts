// File type detection by content (magic bytes), never by extension or the client's
// Content-Type (docs/etapa-4.md, criterion 7). Written in-house: four formats only.
import type { TipoMimeAnexo } from '@glpi/shared';

const comeca = (b: Buffer, assinatura: readonly number[], inicio = 0) =>
  b.length >= inicio + assinatura.length && assinatura.every((v, i) => b[inicio + i] === v);

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** Returns the detected type, or null when the content is not an accepted format. */
export function detectarTipo(b: Buffer): TipoMimeAnexo | null {
  if (comeca(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (comeca(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (comeca(b, ascii('RIFF')) && comeca(b, ascii('WEBP'), 8)) return 'image/webp';
  // The PDF header may be preceded by junk in the first 1024 bytes; we require it at the
  // very start, which every normal writer does.
  if (comeca(b, ascii('%PDF-'))) return 'application/pdf';
  return null;
}
