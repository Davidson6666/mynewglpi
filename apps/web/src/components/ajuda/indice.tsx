import { useRef } from 'react';
import { GRUPOS_DE_AJUDA, type SecaoDeAjuda } from '@/ajuda/conteudo';

function Lista({ secoes, aoEscolher }: { secoes: SecaoDeAjuda[]; aoEscolher?: () => void }) {
  return (
    <div className="flex flex-col gap-3">
      {GRUPOS_DE_AJUDA.map((g) => {
        const doGrupo = secoes.filter((s) => s.grupo === g);
        if (doGrupo.length === 0) return null;
        return (
          <div key={g}>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g}</p>
            <ul className="mt-1 flex flex-col">
              {doGrupo.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} onClick={aoEscolher} className="block break-words rounded-control px-2 py-1.5 text-sm no-underline hover:bg-surface">
                    {s.rotulo}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The index of the menus. On the desktop it stays in view at the side; on the phone it is a list that opens with "Ir para um menu" and
 * closes by itself when a menu is chosen.
 */
export function Indice({ secoes }: { secoes: SecaoDeAjuda[] }) {
  const lista = useRef<HTMLDetailsElement>(null);
  return (
    <>
      <nav aria-label="Índice da ajuda" className="hidden max-h-[calc(100vh-2rem)] overflow-y-auto rounded-card border border-border bg-background p-3 lg:block">
        <Lista secoes={secoes} />
      </nav>
      <details ref={lista} className="rounded-card border border-border bg-background lg:hidden">
        <summary className="flex min-h-11 cursor-pointer items-center px-3 font-medium">Ir para um menu</summary>
        <nav aria-label="Ir para um menu" className="border-t border-border p-3">
          <Lista
            secoes={secoes}
            aoEscolher={() => {
              if (lista.current) lista.current.open = false;
            }}
          />
        </nav>
      </details>
    </>
  );
}
