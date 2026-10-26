import { formatarDataHoraCliente, type ChamadoPortalResumo } from '@glpi/shared';
import { CircleAlert, Clock } from 'lucide-react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';

// Shared pieces of the customer portal. The status text is shown exactly as the API sends it
// (already in customer language); the icon depends only on `precisaDeAcao`, never on the status
// name, so status is never conveyed by color alone.

/** Status line with an icon: a text plus an icon, never color only. */
export function StatusPortal({
  texto,
  precisaDeAcao,
  destaque = false,
}: {
  texto: string;
  precisaDeAcao: boolean;
  destaque?: boolean;
}) {
  const Icone = precisaDeAcao ? CircleAlert : Clock;
  return (
    <span
      className={cn(
        'flex min-w-0 items-start gap-2 break-words',
        destaque ? 'text-lg font-semibold' : 'font-medium',
      )}
    >
      <Icone className={cn('mt-0.5 shrink-0', destaque ? 'size-5' : 'size-4')} aria-hidden />
      <span className="min-w-0">{texto}</span>
    </span>
  );
}

/** One ticket in a list. The whole card is the link, at least 44px high. */
export function CartaoChamado({ chamado }: { chamado: ChamadoPortalResumo }) {
  // The status text may already name the technician ("Sendo atendido por Carlos").
  const tecnicoNoTexto = chamado.tecnico ? chamado.statusTexto.includes(chamado.tecnico) : true;
  return (
    <li>
      <Link
        to={`/meus-chamados/${chamado.id}`}
        className="flex min-h-11 min-w-0 flex-col gap-1 rounded-card border border-border px-4 py-3 no-underline hover:bg-surface"
      >
        <span className="flex flex-wrap items-baseline justify-between gap-x-4">
          <span className="font-mono text-xs break-all text-muted-foreground">
            {chamado.numero}
          </span>
          <span className="text-xs text-muted-foreground">
            Aberto em {formatarDataHoraCliente(new Date(chamado.abertoEm))}
          </span>
        </span>
        <span className="font-medium break-words">{chamado.titulo}</span>
        <StatusPortal texto={chamado.statusTexto} precisaDeAcao={chamado.precisaDeAcao} />
        <span className="text-sm break-words text-muted-foreground">
          Urgência: {chamado.urgencia}
          {chamado.maquina ? ` · ${chamado.maquina}` : ''}
          {chamado.tecnico && !tecnicoNoTexto ? ` · Atendido por ${chamado.tecnico}` : ''}
        </span>
      </Link>
    </li>
  );
}
