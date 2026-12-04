import { AJUSTES_SEM_DESFAZER, CLASSE_AJUSTE, MAX_AJUSTES_LOTE, ROTULO_AJUSTE, type IdDeAjuste } from '@glpi/shared';
import { CATEGORIAS } from '@/components/maquinas/ajustes-categorias';

/** The order of the tweaks on the single-machine screen: a package and a batch follow it, never the order of the clicks. */
export const ORDEM_DA_TELA: IdDeAjuste[] = CATEGORIAS.flatMap((c) => c.ids);

export const naOrdemDaTela = (ids: readonly IdDeAjuste[]): IdDeAjuste[] =>
  [...ids].sort((a, b) => ORDEM_DA_TELA.indexOf(a) - ORDEM_DA_TELA.indexOf(b));

/** The list of tweaks of the catalog, by column, with a box each. Used by the package form and by the loose tweaks of a batch. */
export function EscolherAjustes({
  marcados,
  aoMudar,
}: {
  marcados: IdDeAjuste[];
  aoMudar: (ids: IdDeAjuste[]) => void;
}) {
  const cheio = marcados.length >= MAX_AJUSTES_LOTE;
  const alternar = (id: IdDeAjuste, sim: boolean) =>
    aoMudar(naOrdemDaTela(sim ? [...marcados.filter((x) => x !== id), id] : marcados.filter((x) => x !== id)));
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">
        {marcados.length} de {MAX_AJUSTES_LOTE} ajustes marcados. Eles rodam na ordem em que aparecem aqui.
      </p>
      <div className="max-h-72 overflow-y-auto rounded-control border border-border p-2">
        {CATEGORIAS.map((cat) => (
          <details key={cat.titulo} className="mb-2">
            <summary className="cursor-pointer text-sm font-semibold">
              {cat.titulo}
              {cat.ids.some((id) => marcados.includes(id)) && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">({cat.ids.filter((id) => marcados.includes(id)).length} marcados)</span>
              )}
            </summary>
            <ul className="mt-1 flex flex-col gap-1">
              {cat.ids.map((id) => {
                const marcado = marcados.includes(id);
                return (
                  <li key={id} className="flex flex-wrap items-start gap-x-2">
                    <label className="flex min-w-0 items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1 size-4 shrink-0"
                        checked={marcado}
                        disabled={!marcado && cheio}
                        onChange={(e) => alternar(id, e.target.checked)}
                      />
                      <span className="min-w-0 break-words">{ROTULO_AJUSTE[id]}</span>
                    </label>
                    {AJUSTES_SEM_DESFAZER.includes(id) ? (
                      <span className="shrink-0 text-xs font-medium text-muted-foreground">Sem desfazer</span>
                    ) : CLASSE_AJUSTE[id] === 'avancado' ? (
                      <span className="shrink-0 text-xs font-medium text-muted-foreground">Avançado</span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </details>
        ))}
      </div>
    </div>
  );
}
