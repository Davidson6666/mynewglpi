import {
  ROTULO_STATUS,
  ROTULO_URGENCIA,
  type StatusChamado,
  type Urgencia as TipoUrgencia,
} from '@glpi/shared';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Lock,
  MessageCircle,
  Pause,
  Play,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

// Standard status colors (docs/design.md): label + icon, never color alone.
const ESTILO = {
  aberto: 'bg-[var(--status-aberto-bg)] text-[var(--status-aberto-fg)]',
  atendimento: 'bg-[var(--status-atendimento-bg)] text-[var(--status-atendimento-fg)]',
  aguardando: 'bg-[var(--status-aguardando-bg)] text-[var(--status-aguardando-fg)]',
  atrasado: 'bg-[var(--status-atrasado-bg)] text-[var(--status-atrasado-fg)]',
  resolvido: 'bg-[var(--status-resolvido-bg)] text-[var(--status-resolvido-fg)]',
  fechado: 'bg-[var(--status-fechado-bg)] text-[var(--status-fechado-fg)]',
} as const;

function grupo(status: StatusChamado) {
  if (status === 'aberto') return { estilo: ESTILO.aberto, Icone: Circle };
  if (status === 'em_atendimento') return { estilo: ESTILO.atendimento, Icone: Play };
  if (status === 'resolvido') return { estilo: ESTILO.resolvido, Icone: CheckCircle2 };
  if (status === 'fechado') return { estilo: ESTILO.fechado, Icone: Lock };
  return { estilo: ESTILO.aguardando, Icone: Pause };
}

/** "Atrasado" overrides the color of any active status and keeps the status name. */
export function BadgeStatus({ status, atrasado }: { status: StatusChamado; atrasado?: boolean }) {
  const { estilo, Icone } = grupo(status);
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-control px-1.5 py-0.5 text-xs font-medium',
        atrasado ? ESTILO.atrasado : estilo,
      )}
    >
      {atrasado ? (
        <AlertTriangle className="size-3" aria-hidden />
      ) : (
        <Icone className="size-3" aria-hidden />
      )}
      {ROTULO_STATUS[status]}
      {atrasado && ' · atrasado'}
    </span>
  );
}

/** The customer wrote back: the team has to look at the ticket. Icon and text, never color alone. */
export function BadgeClienteRespondeu() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-control bg-[var(--status-aguardando-bg)] px-1.5 py-0.5 text-xs font-medium text-[var(--status-aguardando-fg)]">
      <MessageCircle className="size-3" aria-hidden />
      Cliente respondeu
    </span>
  );
}

const BARRAS: Record<TipoUrgencia, number> = { critica: 4, alta: 3, media: 2, baixa: 1 };

/** Urgency as label + 1-4 bars; only "Crítico" uses color. */
export function Urgencia({
  urgencia,
  declarada,
}: {
  urgencia: TipoUrgencia;
  declarada?: TipoUrgencia | null;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-xs font-medium',
        urgencia === 'critica' && 'text-destructive',
      )}
    >
      <span className="inline-flex items-end gap-px" aria-hidden>
        {[1, 2, 3, 4].map((n) => (
          <span
            key={n}
            className={cn('w-1 rounded-sm', n <= BARRAS[urgencia] ? 'bg-current' : 'bg-border')}
            style={{ height: `${4 + n * 2}px` }}
          />
        ))}
      </span>
      {ROTULO_URGENCIA[urgencia]}
      {declarada && declarada !== urgencia && (
        <span className="font-normal text-muted-foreground">
          (cliente: {ROTULO_URGENCIA[declarada]})
        </span>
      )}
    </span>
  );
}

/** Current time, refreshed every 30 s (for countdowns). */
export function useAgora(): number {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return agora;
}

function duracao(ms: number): string {
  const min = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h}h${min % 60 ? ` ${min % 60}min` : ''}`;
  return `${Math.round(h / 24)} dias`;
}

interface ComPrazos {
  status: StatusChamado;
  primeiroAtendimentoEm: string | null;
  prazoPrimeiroAtendimento: string;
  prazoResolucao: string | null;
}

/** Which deadline applies now: first response until someone acts, then resolution. */
export function prazoAtual(c: ComPrazos): { rotulo: string; vence: number | null } {
  if (c.status === 'resolvido' || c.status === 'fechado') return { rotulo: '', vence: null };
  if (!c.primeiroAtendimentoEm)
    return { rotulo: '1º atendimento', vence: Date.parse(c.prazoPrimeiroAtendimento) };
  return { rotulo: 'Resolução', vence: c.prazoResolucao ? Date.parse(c.prazoResolucao) : null };
}

export function estaAtrasado(c: ComPrazos, agora: number): boolean {
  const { vence } = prazoAtual(c);
  return vence !== null && vence < agora;
}

export function Prazo({ c, agora }: { c: ComPrazos; agora: number }) {
  const { rotulo, vence } = prazoAtual(c);
  if (!rotulo) return null;
  if (vence === null) {
    return <span className="text-xs text-muted-foreground tabular">{rotulo}: pausado</span>;
  }
  const falta = vence - agora;
  return (
    <span
      className={cn(
        'text-xs tabular',
        falta < 0 ? 'font-medium text-destructive' : 'text-muted-foreground',
      )}
    >
      {rotulo}: {falta < 0 ? `atrasado há ${duracao(falta)}` : `vence em ${duracao(falta)}`}
    </span>
  );
}
