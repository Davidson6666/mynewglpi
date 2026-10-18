import type { StatusSolicitacaoLgpd } from '@glpi/shared';
import { cn } from '@/lib/utils';

// Status of a data request (copy or deletion). The text is always shown: colour is only a help.
const ESTILO: Record<StatusSolicitacaoLgpd, string> = {
  aberta: 'bg-[var(--status-aberto-bg)] text-[var(--status-aberto-fg)]',
  em_andamento: 'bg-[var(--status-atendimento-bg)] text-[var(--status-atendimento-fg)]',
  concluida: 'bg-[var(--status-resolvido-bg)] text-[var(--status-resolvido-fg)]',
  recusada: 'bg-[var(--status-fechado-bg)] text-[var(--status-fechado-fg)]',
};

/** Status as a text badge (the API already sends the words: Recebido, Em análise...). */
export function StatusLgpd({ status, texto }: { status: StatusSolicitacaoLgpd; texto: string }) {
  return (
    <span
      className={cn(
        'inline-flex rounded-control px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        ESTILO[status],
      )}
    >
      {texto}
    </span>
  );
}

/** Open: not yet answered (aberta) or being analysed (em_andamento). */
export function pedidoAberto(status: StatusSolicitacaoLgpd): boolean {
  return status === 'aberta' || status === 'em_andamento';
}
