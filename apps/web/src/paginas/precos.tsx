import { formatarCentavos, type LinhaDePreco } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import { formatarDataHora } from '@/lib/utils';
import { centavosDoTexto } from './orcamento';
import { Cabecalho } from './placeholders';

// The reference prices (David, 2026-11-15; docs/superpowers/specs/2026-11-14-relatorio-da-maquina-design.md): what the report of a machine uses to
// say how much an upgrade or a new machine costs, about. Filled by hand here; the weekly routine of the stores will fill the same table later,
// once the Mercado Livre data is set (docs/ligar-os-precos.md). Each price shows when it was set and by whom (a person or a routine).

const textoDosCentavos = (c: number) => (c / 100).toFixed(2).replace('.', ',');

function LinhaDoPreco({ l, pode }: { l: LinhaDePreco; pode: boolean }) {
  const [minimo, setMinimo] = useState(l.preco ? textoDosCentavos(l.preco.minimoCentavos) : '');
  const [mediano, setMediano] = useState(l.preco ? textoDosCentavos(l.preco.medianoCentavos) : '');
  const [maximo, setMaximo] = useState(l.preco ? textoDosCentavos(l.preco.maximoCentavos) : '');
  const [lojas, setLojas] = useState(String(l.preco?.lojas ?? 0));
  const [erro, setErro] = useState<string | null>(null);
  const salvar = useEnvio(
    () => {
      const [a, b, c] = [
        centavosDoTexto(minimo),
        centavosDoTexto(mediano),
        centavosDoTexto(maximo),
      ];
      if (
        a === null ||
        b === null ||
        c === null ||
        !minimo.trim() ||
        !mediano.trim() ||
        !maximo.trim()
      ) {
        return Promise.reject(
          new Error('Preencha os três preços com números, por exemplo 199,90.'),
        );
      }
      return api(`/api/precos/${l.chave}`, {
        metodo: 'PUT',
        corpo: {
          minimoCentavos: a,
          medianoCentavos: b,
          maximoCentavos: c,
          lojas: Number(lojas) || 0,
        },
      });
    },
    [['precos']],
    () => setErro(null),
  );
  const apagar = useEnvio(() => api(`/api/precos/${l.chave}`, { metodo: 'DELETE' }), [['precos']]);

  return (
    <li className="rounded-card border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">{l.rotulo}</p>
        <p className="text-xs text-muted-foreground">
          {l.preco
            ? `Mediano ${formatarCentavos(l.preco.medianoCentavos)} · ${l.preco.fonte === 'manual' ? 'preenchido à mão' : `pela rotina (${l.preco.fonte})`} em ${formatarDataHora(l.preco.atualizadoEm).slice(0, 10)}`
            : 'Sem preço cadastrado'}
        </p>
      </div>
      {pode && (
        <div className="mt-2 grid gap-2 sm:grid-cols-5">
          <Campo
            rotulo="Mínimo (R$)"
            inputMode="decimal"
            value={minimo}
            onChange={(e) => setMinimo(e.target.value)}
          />
          <Campo
            rotulo="Mediano (R$)"
            inputMode="decimal"
            value={mediano}
            onChange={(e) => setMediano(e.target.value)}
          />
          <Campo
            rotulo="Máximo (R$)"
            inputMode="decimal"
            value={maximo}
            onChange={(e) => setMaximo(e.target.value)}
          />
          <Campo
            rotulo="Lojas"
            inputMode="numeric"
            value={lojas}
            onChange={(e) => setLojas(e.target.value)}
          />
          <div className="flex items-end gap-2">
            <Button
              tamanho="pequeno"
              carregando={salvar.isPending}
              onClick={() => {
                setErro(null);
                salvar.mutate(undefined, { onError: (e) => setErro(mensagemDeErro(e)) });
              }}
            >
              Salvar
            </Button>
            {l.preco && (
              <Button
                variante="secundario"
                tamanho="pequeno"
                carregando={apagar.isPending}
                onClick={() => apagar.mutate(undefined)}
              >
                Apagar
              </Button>
            )}
          </div>
        </div>
      )}
      {(erro || salvar.erroGeral) && (
        <p className="mt-2 text-destructive">{erro ?? mensagemDeErro(salvar.erroGeral)}</p>
      )}
    </li>
  );
}

export function Precos() {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'fazer_orcamentos') : false;
  const q = useQuery({ queryKey: ['precos'], queryFn: () => api<LinhaDePreco[]>('/api/precos') });
  const porCategoria = new Map<string, LinhaDePreco[]>();
  for (const l of q.data ?? [])
    porCategoria.set(l.categoria, [...(porCategoria.get(l.categoria) ?? []), l]);
  const ROTULO_CATEGORIA: Record<string, string> = {
    armazenamento: 'Armazenamento',
    memoria: 'Memória',
    upgrade: 'Upgrade com troca de placa',
    notebook: 'Notebook',
    maquina_nova: 'Máquina nova',
    processador: 'Processador (sem trocar a placa)',
  };

  return (
    <div className="flex flex-col gap-4">
      <Cabecalho titulo="Preços de referência" />
      <Alerta tipo="info">
        Estes preços alimentam o relatório de upgrade de cada máquina (Upgrade, na ficha da
        máquina). São valores aproximados: use a faixa que você encontrou nas lojas. Quando a rotina
        semanal de preços for ligada, ela passa a preencher esta mesma tabela e a coluna mostra
        "pela rotina".
      </Alerta>
      {q.isPending ? (
        <Carregando />
      ) : q.isError ? (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      ) : (
        [...porCategoria.entries()].map(([categoria, linhas]) => (
          <section
            key={categoria}
            aria-label={ROTULO_CATEGORIA[categoria] ?? categoria}
            className="flex flex-col gap-2"
          >
            <h2 className="font-semibold">{ROTULO_CATEGORIA[categoria] ?? categoria}</h2>
            <ul className="flex flex-col gap-2">
              {linhas.map((l) => (
                <LinhaDoPreco key={l.chave} l={l} pode={pode} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
