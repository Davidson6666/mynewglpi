import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const estilos = {
  erro: {
    classe: 'bg-destructive-surface text-destructive-text',
    Icone: CircleAlert,
    role: 'alert',
  },
  // Warning: something may already have happened, so check before acting (amber, as the
  // "aguardando" status). The icon and the text carry the meaning, not the colour alone.
  aviso: {
    classe: 'bg-[var(--status-aguardando-bg)] text-[var(--status-aguardando-fg)]',
    Icone: TriangleAlert,
    role: 'alert',
  },
  sucesso: { classe: 'bg-success-surface text-success-text', Icone: CircleCheck, role: 'status' },
  info: { classe: 'bg-surface text-foreground border border-border', Icone: Info, role: 'status' },
} as const;

export function Alerta({
  tipo,
  children,
  className,
}: {
  tipo: keyof typeof estilos;
  children: ReactNode;
  className?: string;
}) {
  const { classe, Icone, role } = estilos[tipo];
  return (
    <div role={role} className={cn('flex gap-2 rounded-card p-3', classe, className)}>
      <Icone className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
