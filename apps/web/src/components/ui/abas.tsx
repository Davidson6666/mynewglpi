import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface Aba {
  id: string;
  rotulo: string;
  conteudo: ReactNode;
}

/**
 * WAI-ARIA tabs: arrow keys move between tabs, only the active tab is in the tab order.
 * The tab list scrolls inside itself on narrow screens; the page never scrolls sideways.
 */
export function Abas({
  abas,
  ativa,
  aoMudar,
  rotulo,
}: {
  abas: Aba[];
  ativa: string;
  aoMudar: (id: string) => void;
  rotulo: string;
}) {
  const base = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  const teclado = (e: KeyboardEvent) => {
    const i = abas.findIndex((a) => a.id === ativa);
    const proxima =
      e.key === 'ArrowRight'
        ? abas[(i + 1) % abas.length]
        : e.key === 'ArrowLeft'
          ? abas[(i - 1 + abas.length) % abas.length]
          : e.key === 'Home'
            ? abas[0]
            : e.key === 'End'
              ? abas[abas.length - 1]
              : undefined;
    if (proxima) {
      e.preventDefault();
      aoMudar(proxima.id);
      refs.current[proxima.id]?.focus();
    }
  };

  return (
    <div>
      <div
        role="tablist"
        aria-label={rotulo}
        onKeyDown={teclado}
        className="flex gap-1 overflow-x-auto border-b border-border"
      >
        {abas.map((a) => (
          <button
            key={a.id}
            ref={(el) => {
              refs.current[a.id] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-aba-${a.id}`}
            aria-selected={a.id === ativa}
            aria-controls={`${base}-painel-${a.id}`}
            tabIndex={a.id === ativa ? 0 : -1}
            onClick={() => aoMudar(a.id)}
            className={cn(
              '-mb-px min-h-11 shrink-0 border-b-2 px-3 font-medium sm:min-h-9',
              a.id === ativa
                ? 'border-accent text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {a.rotulo}
          </button>
        ))}
      </div>
      {abas.map((a) => (
        <div
          key={a.id}
          role="tabpanel"
          id={`${base}-painel-${a.id}`}
          aria-labelledby={`${base}-aba-${a.id}`}
          hidden={a.id !== ativa}
          tabIndex={0}
          className="pt-4"
        >
          {a.id === ativa && a.conteudo}
        </div>
      ))}
    </div>
  );
}
