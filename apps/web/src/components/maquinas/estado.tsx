import { estadoDoAgente } from '@glpi/shared';
import { CircleDashed, Hourglass, Wifi, WifiOff } from 'lucide-react';
import { cn } from '@/lib/utils';

/** "agora", "há 5 min", "há 3 h", "há 2 dias": how long ago something happened, for a quick read of a list. */
export function tempoDesde(iso: string | null, agora: Date = new Date()): string {
  if (!iso) return '—';
  const min = Math.max(0, Math.floor((agora.getTime() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  return `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
}

const ESTILOS = {
  online: {
    texto: 'Online',
    classe: 'bg-[var(--status-resolvido-bg)] text-[var(--status-resolvido-fg)]',
    Icone: Wifi,
  },
  offline: {
    texto: 'Offline',
    classe: 'bg-[var(--status-aguardando-bg)] text-[var(--status-aguardando-fg)]',
    Icone: WifiOff,
  },
  sem_agente: {
    texto: 'Sem agente',
    classe: 'bg-[var(--status-fechado-bg)] text-[var(--status-fechado-fg)]',
    Icone: CircleDashed,
  },
  aguardando: {
    texto: 'Aguardando aprovação',
    classe: 'bg-[var(--status-aberto-bg)] text-[var(--status-aberto-fg)]',
    Icone: Hourglass,
  },
} as const;

/** State of a machine in a list: label and icon, never color alone (docs/design.md). */
export function EstadoDaMaquina({
  statusAgente,
  ultimoContatoEm,
  aguardandoAprovacao = false,
}: {
  statusAgente: string;
  ultimoContatoEm: string | null;
  aguardandoAprovacao?: boolean;
}) {
  const chave = aguardandoAprovacao ? 'aguardando' : estadoDoAgente(statusAgente, ultimoContatoEm);
  const { texto, classe, Icone } = ESTILOS[chave];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-control px-1.5 py-0.5 text-xs font-medium',
        classe,
      )}
    >
      <Icone className="size-3" aria-hidden />
      {texto}
    </span>
  );
}
