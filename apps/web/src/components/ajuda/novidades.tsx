import type { MudancaDeAjuda, SecaoDeAjuda } from '@/ajuda/conteudo';
import { formatarData } from '@/lib/utils';

/** The latest changes of the whole system, each one linking to the section of its menu. */
export function Novidades({ itens }: { itens: { secao: Pick<SecaoDeAjuda, 'id' | 'rotulo'>; mudanca: MudancaDeAjuda }[] }) {
  if (itens.length === 0) return null;
  return (
    <section aria-labelledby="titulo-novidades" className="rounded-card border border-border bg-surface p-4">
      <h2 id="titulo-novidades" className="text-base font-semibold">
        Novidades
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">O que mudou por último no sistema. Clique no nome do menu para ver o detalhe.</p>
      <ol className="mt-3 flex flex-col divide-y divide-border">
        {itens.map(({ secao, mudanca }) => (
          <li key={`${secao.id}-${mudanca.data}-${mudanca.texto}`} className="py-2 text-sm">
            <div className="flex flex-wrap items-center gap-x-2">
              <span className="tabular text-xs font-semibold">{formatarData(mudanca.data)}</span>
              <a href={`#${secao.id}`} className="font-medium">
                {secao.rotulo}
              </a>
            </div>
            <p className="mt-0.5 break-words text-muted-foreground">{mudanca.texto}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
