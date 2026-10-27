import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatarDataHora(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

/** "17/10/2026" in Brasília time, for timestamps shown to the customer. */
export function formatarDataPortal(iso: string): string {
  return new Date(iso).toLocaleDateString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function formatarData(iso: string | null): string {
  if (!iso) return '—';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

/** Applies the CNPJ mask while typing (00.000.000/0000-00). */
export function mascaraCnpj(valor: string): string {
  const d = valor.replace(/\D/g, '').slice(0, 14);
  return d
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d)/, '$1-$2');
}

/** Reads a File as base64 (without the data: prefix). */
export function lerComoBase64(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result).replace(/^data:[^,]*,/, ''));
    leitor.onerror = () => reject(leitor.error ?? new Error('read failed'));
    leitor.readAsDataURL(arquivo);
  });
}

/** Empty strings become null (the API treats null as "clear the field"). */
export function valoresDoFormulario(form: HTMLFormElement): Record<string, string | null> {
  const r: Record<string, string | null> = {};
  for (const [k, v] of new FormData(form))
    r[k] = typeof v === 'string' && v.trim() ? v.trim() : null;
  return r;
}

export { formatarMinutos } from '@glpi/shared';
