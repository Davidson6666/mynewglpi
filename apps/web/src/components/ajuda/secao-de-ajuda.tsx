import { Link } from 'react-router';
import type { SecaoDeAjuda } from '@/ajuda/conteudo';
import { variantes } from '@/components/ui/button';
import { tem, useSessao } from '@/lib/sessao';
import { cn, formatarData } from '@/lib/utils';

/** One menu of the system, explained in four blocks. Anyone of the team reads it; only who may open the screen gets the button. */
export function SecaoDeAjudaCartao({ secao }: { secao: SecaoDeAjuda }) {
  const { data: eu } = useSessao();
  const podeAbrir = !!secao.caminho && !!eu && (secao.permissoes.length === 0 || tem(eu, ...secao.permissoes));
  const idTitulo = `ajuda-${secao.id}`;
  return (
    <section id={secao.id} aria-labelledby={idTitulo} className="scroll-mt-24 rounded-card border border-border bg-background p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={idTitulo} className="break-words text-lg font-semibold">
            {secao.rotulo}
          </h3>
          <p className="text-xs text-muted-foreground">{secao.grupo}</p>
        </div>
        {podeAbrir && secao.caminho && (
          <Link to={secao.caminho} className={cn(variantes({ variante: 'secundario', tamanho: 'pequeno' }), 'no-underline')}>
            Abrir a tela
          </Link>
        )}
      </div>

      <h4 className="mt-4 text-sm font-semibold">Para que serve</h4>
      <p className="mt-1 max-w-prose text-sm">{secao.paraQueServe}</p>

      <h4 className="mt-4 text-sm font-semibold">O que tem na tela</h4>
      <ul className="mt-1 flex list-disc flex-col gap-1 pl-5 text-sm">
        {secao.naTela.map((t) => (
          <li key={t} className="break-words">
            {t}
          </li>
        ))}
      </ul>

      <h4 className="mt-4 text-sm font-semibold">O que mudou</h4>
      {secao.mudancas.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">Sem mudanças recentes neste menu.</p>
      ) : (
        <ol className="mt-1 flex flex-col gap-2 text-sm">
          {secao.mudancas.map((m) => (
            <li key={`${m.data}-${m.texto}`} className="rounded-control bg-muted px-3 py-2">
              <span className="tabular mr-2 text-xs font-semibold">{formatarData(m.data)}</span>
              <span className="break-words">{m.texto}</span>
            </li>
          ))}
        </ol>
      )}

      <h4 className="mt-4 text-sm font-semibold">Quem pode usar</h4>
      <p className="mt-1 max-w-prose text-sm">{secao.quemPode}</p>
    </section>
  );
}
