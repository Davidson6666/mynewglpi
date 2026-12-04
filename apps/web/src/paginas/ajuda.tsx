import { useState } from 'react';
import { GRUPOS_DE_AJUDA, SECOES_DE_AJUDA, buscar, novidades } from '@/ajuda/conteudo';
import { Indice } from '@/components/ajuda/indice';
import { Novidades } from '@/components/ajuda/novidades';
import { SecaoDeAjudaCartao } from '@/components/ajuda/secao-de-ajuda';
import { classeInput } from '@/components/ui/campo';
import { Vazio } from '@/components/ui/estados';
import { Cabecalho } from './placeholders';

/**
 * "Ajuda": one section per menu of the system, in plain Portuguese, with what changed in each and who may use it. The text lives in
 * ajuda/conteudo.ts. Desenho: docs/superpowers/specs/2026-12-04-pagina-de-ajuda-design.md.
 */
export function Ajuda() {
  const [termo, setTermo] = useState('');
  const achadas = buscar(SECOES_DE_AJUDA, termo);
  const buscando = termo.trim() !== '';

  return (
    <div className="flex flex-col gap-4">
      <Cabecalho titulo="Ajuda" />
      <p className="max-w-prose text-sm text-muted-foreground">
        Aqui está cada menu do sistema explicado: para que serve, o que tem na tela, o que mudou e quem pode usar. Use a busca para achar um assunto.
      </p>
      <div>
        <label htmlFor="busca-ajuda" className="mb-1 block text-sm font-medium">
          Buscar na ajuda
        </label>
        <input
          id="busca-ajuda"
          type="search"
          value={termo}
          onChange={(e) => setTermo(e.target.value)}
          className={`${classeInput} sm:max-w-md`}
          autoComplete="off"
          placeholder="Ex.: lotes, orçamento, backup"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start">
        <div className="lg:sticky lg:top-4">
          <Indice secoes={achadas} />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          {!buscando && <Novidades itens={novidades(SECOES_DE_AJUDA, 8)} />}
          {achadas.length === 0 && <Vazio titulo={`Nada encontrado para “${termo.trim()}”.`}>Tente outra palavra, por exemplo o nome de um menu.</Vazio>}
          {GRUPOS_DE_AJUDA.map((g) => {
            const doGrupo = achadas.filter((s) => s.grupo === g);
            if (doGrupo.length === 0) return null;
            return (
              <div key={g} className="flex flex-col gap-4">
                <h2 className="text-lg font-semibold">{g}</h2>
                {doGrupo.map((s) => (
                  <SecaoDeAjudaCartao key={s.id} secao={s} />
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
