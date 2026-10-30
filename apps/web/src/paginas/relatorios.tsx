import {
  ROTULO_TIPO_RELATORIO,
  TIPOS_RELATORIO,
  mesDaData,
  type FormatoRelatorio,
  type RelatorioGerado,
  type SecaoDoRelatorio,
  type TipoRelatorio,
} from '@glpi/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AreaTexto, Campo, Selecao } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { ErroDaApi, api, mensagemDeErro } from '@/lib/api';
import { baixarArquivo } from '@/lib/baixar';
import { tem, useSessao } from '@/lib/sessao';
import { Cabecalho } from './placeholders';

/** Today as a Brasília date (AAAA-MM-DD). */
function hojeEmBrasilia(): string {
  return new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
}

function mesPassado(): { de: string; ate: string } {
  const atual = mesDaData(hojeEmBrasilia());
  const ultimoDiaDoAnterior = new Date(Date.parse(`${atual.de}T12:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
  return mesDaData(ultimoDiaDoAnterior);
}

/** The server says what is wrong with each field ("A data final não pode ser antes da inicial."): show those words, not the generic line. */
function mensagemDoPedido(e: unknown): string {
  if (e instanceof ErroDaApi) {
    const campos = Object.values(e.campos);
    if (campos.length > 0) return campos.join(' ');
  }
  return mensagemDeErro(e);
}

interface ConsultaDaTela {
  tipo: TipoRelatorio;
  de: string;
  ate: string;
  clienteId: string;
  /** Inventory only. */
  unidadeId: string;
  etiqueta: string;
  recomendacoes: string;
}

/** What the person asked: sent to the screen (GET) and to the file (POST), always the same. */
function corpoDaConsulta(c: ConsultaDaTela) {
  // The inventory is the state of today: it has no period, so the server is given today's date and ignores it.
  const periodo = c.tipo === 'inventario' ? { de: hojeEmBrasilia(), ate: hojeEmBrasilia() } : c;
  return {
    de: periodo.de,
    ate: periodo.ate,
    ...(c.clienteId ? { clienteId: c.clienteId } : {}),
    ...(c.tipo === 'inventario' && c.unidadeId ? { unidadeId: c.unidadeId } : {}),
    ...(c.tipo === 'inventario' && c.etiqueta ? { etiqueta: c.etiqueta } : {}),
  };
}

/**
 * Reports (stage 6): the monthly report of a customer, productivity per technician, SLA and reopenings, on the screen and in CSV. A
 * technician only sees their own productivity. Every file that is taken goes to the audit (kind, period and format).
 */
export function Relatorios() {
  const { data: eu } = useSessao();
  const veTudo = eu ? tem(eu, 'ver_relatorios') : false;
  const tipos = TIPOS_RELATORIO.filter((t) => veTudo || t === 'tecnicos');
  const [consulta, setConsulta] = useState<ConsultaDaTela>(() => ({
    tipo: veTudo ? 'mensal_cliente' : 'tecnicos',
    ...mesDaData(hojeEmBrasilia()),
    clienteId: '',
    unidadeId: '',
    etiqueta: '',
    recomendacoes: '',
  }));
  const [pedido, setPedido] = useState<ConsultaDaTela | null>(null);
  const mudar = (parte: Partial<ConsultaDaTela>) => {
    setConsulta((c) => ({ ...c, ...parte }));
    setPedido(null);
  };

  const clientes = useQuery({
    queryKey: ['clientes', 'para-relatorio'],
    queryFn: () => api<{ id: string; nome: string }[]>('/api/clientes'),
    enabled: veTudo,
  });
  const inventario = consulta.tipo === 'inventario';
  const precisaCliente = consulta.tipo === 'mensal_cliente' || inventario;
  const pronto = !precisaCliente || consulta.clienteId !== '';
  // Units and labels of the chosen customer, to narrow the inventory down.
  const doCliente = useQuery({
    queryKey: ['clientes', consulta.clienteId, 'para-inventario'],
    queryFn: async () => {
      const [c, etiquetas] = await Promise.all([
        api<{ unidades: { id: string; nome: string; ativo: boolean }[] }>(
          `/api/clientes/${consulta.clienteId}`,
        ),
        api<string[]>(`/api/clientes/${consulta.clienteId}/tags`),
      ]);
      return { unidades: c.unidades.filter((u) => u.ativo), etiquetas };
    },
    enabled: inventario && consulta.clienteId !== '',
  });

  const q = useQuery({
    queryKey: ['relatorio', pedido],
    queryFn: () => {
      const p = pedido as ConsultaDaTela;
      const params = new URLSearchParams(corpoDaConsulta(p));
      return api<RelatorioGerado>(`/api/relatorios/${p.tipo}?${params.toString()}`);
    },
    enabled: pedido !== null,
    staleTime: 0,
  });

  const baixar = useMutation({
    mutationFn: (formato: FormatoRelatorio) =>
      baixarArquivo(
        `/api/relatorios/${consulta.tipo}/exportar`,
        {
          ...corpoDaConsulta(consulta),
          formato,
          ...(consulta.tipo === 'mensal_cliente' && consulta.recomendacoes.trim()
            ? { recomendacoes: consulta.recomendacoes }
            : {}),
        },
        `relatorio-${consulta.tipo}.${formato}`,
      ),
  });

  return (
    <>
      <Cabecalho titulo="Relatórios" />
      {!veTudo && (
        <p className="mb-4 text-sm text-muted-foreground">
          Aqui você vê só os seus próprios números de atendimento.
        </p>
      )}
      <form
        className="mb-6 flex flex-col gap-4 rounded-card border border-border p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (pronto) setPedido(consulta);
        }}
      >
        <Selecao
          rotulo="Relatório"
          value={consulta.tipo}
          onChange={(e) => mudar({ tipo: e.target.value as TipoRelatorio })}
        >
          {tipos.map((t) => (
            <option key={t} value={t}>
              {ROTULO_TIPO_RELATORIO[t]}
            </option>
          ))}
        </Selecao>
        {!inventario && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Campo
                rotulo="De"
                type="date"
                value={consulta.de}
                onChange={(e) => mudar({ de: e.target.value })}
                required
              />
              <Campo
                rotulo="Até"
                type="date"
                value={consulta.ate}
                onChange={(e) => mudar({ ate: e.target.value })}
                required
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variante="secundario"
                tamanho="pequeno"
                onClick={() => mudar(mesDaData(hojeEmBrasilia()))}
              >
                Este mês
              </Button>
              <Button
                type="button"
                variante="secundario"
                tamanho="pequeno"
                onClick={() => mudar(mesPassado())}
              >
                Mês passado
              </Button>
            </div>
          </>
        )}
        {veTudo && (
          <Selecao
            rotulo={precisaCliente ? 'Cliente' : 'Cliente (opcional)'}
            value={consulta.clienteId}
            onChange={(e) => mudar({ clienteId: e.target.value, unidadeId: '', etiqueta: '' })}
            required={precisaCliente}
          >
            <option value="">{precisaCliente ? 'Escolha o cliente' : 'Todos os clientes'}</option>
            {(clientes.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </Selecao>
        )}
        {inventario && consulta.clienteId !== '' && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Selecao
              rotulo="Unidade (opcional)"
              value={consulta.unidadeId}
              onChange={(e) => mudar({ unidadeId: e.target.value })}
            >
              <option value="">Todas as unidades</option>
              {(doCliente.data?.unidades ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nome}
                </option>
              ))}
            </Selecao>
            <Selecao
              rotulo="Etiqueta (opcional)"
              value={consulta.etiqueta}
              onChange={(e) => mudar({ etiqueta: e.target.value })}
            >
              <option value="">Todas as máquinas</option>
              {(doCliente.data?.etiquetas ?? []).map((e) => (
                <option key={e} value={e}>
                  {e}
                </option>
              ))}
            </Selecao>
          </div>
        )}
        {consulta.tipo === 'mensal_cliente' && (
          <AreaTexto
            rotulo="Recomendações da equipe (opcional)"
            ajuda="Vai só no arquivo que você baixar, uma por linha. Não fica guardado no sistema."
            value={consulta.recomendacoes}
            onChange={(e) => setConsulta((c) => ({ ...c, recomendacoes: e.target.value }))}
            maxLength={2000}
          />
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!pronto}>
            Ver relatório
          </Button>
          <Button
            type="button"
            variante="secundario"
            disabled={!pronto}
            carregando={baixar.isPending}
            onClick={() => baixar.mutate('csv')}
          >
            <Download className="size-4" aria-hidden />
            Baixar CSV
          </Button>
          <Button
            type="button"
            variante="secundario"
            disabled={!pronto}
            carregando={baixar.isPending}
            onClick={() => baixar.mutate('pdf')}
          >
            <Download className="size-4" aria-hidden />
            Baixar PDF
          </Button>
        </div>
        {baixar.isError && <Alerta tipo="erro">{mensagemDoPedido(baixar.error)}</Alerta>}
        {baixar.isSuccess && (
          <Alerta tipo="info">
            Arquivo baixado ({baixar.data}). O download ficou registrado na auditoria.
          </Alerta>
        )}
      </form>
      {pedido && q.isPending && <Carregando />}
      {pedido && q.isError && (
        <ErroAoCarregar
          mensagem={mensagemDoPedido(q.error)}
          tentarDeNovo={() => void q.refetch()}
        />
      )}
      {pedido && q.data && <RelatorioNaTela r={q.data} />}
    </>
  );
}

function RelatorioNaTela({ r }: { r: RelatorioGerado }) {
  return (
    <article aria-label={r.titulo} className="flex flex-col gap-6">
      <header>
        <h2 className="text-lg font-semibold">{r.titulo}</h2>
        <p className="text-sm text-muted-foreground">
          {r.tipo === 'inventario'
            ? `Posição em ${r.periodo.ate}`
            : `De ${r.periodo.de} até ${r.periodo.ate}`}
          {r.cliente ? ` · ${r.cliente}` : ''}
        </p>
        {r.nota && <p className="mt-1 text-xs text-muted-foreground">{r.nota}</p>}
      </header>
      {r.secoes.map((s) => (
        <SecaoDoRelatorioNaTela key={s.titulo} s={s} />
      ))}
    </article>
  );
}

/** A table on a wide screen; on a phone every row becomes a small card, so nothing scrolls sideways. */
function SecaoDoRelatorioNaTela({ s: secao }: { s: SecaoDoRelatorio }) {
  // The columns meant only for the spreadsheet (CSV) are not shown: the screen is for reading.
  const s = { ...secao, colunas: secao.colunas.filter((c) => c.destino !== 'csv') };
  const [primeira, segunda] = s.colunas;
  return (
    <section aria-label={s.titulo} className="flex min-w-0 flex-col gap-2">
      <h3 className="font-semibold">{s.titulo}</h3>
      {s.linhas.length === 0 ? (
        <Vazio titulo="Nada neste período." />
      ) : (
        <>
          <table className="hidden w-full table-fixed border-collapse text-sm md:table">
            <thead>
              <tr className="border-b border-border text-left">
                {s.colunas.map((c) => (
                  <th key={c.chave} scope="col" className="px-2 py-1.5 font-medium break-words">
                    {c.rotulo}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.linhas.map((l, i) => (
                <tr key={i} className="border-b border-border align-top">
                  {s.colunas.map((c) => (
                    <td key={c.chave} className="tabular px-2 py-1.5 break-words">
                      {l[c.chave] ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="flex flex-col divide-y divide-border rounded-card border border-border md:hidden">
            {s.linhas.map((l, i) => (
              <li key={i} className="p-3">
                {s.colunas.length === 2 && primeira && segunda ? (
                  // A list of "what / how much": the first column is the label of the second.
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 break-words">{l[primeira.chave] ?? '—'}</span>
                    <span className="tabular shrink-0 font-medium">{l[segunda.chave] ?? '—'}</span>
                  </div>
                ) : (
                  <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1 text-sm">
                    {s.colunas.map((c) => (
                      <div key={c.chave} className="contents">
                        <dt className="text-muted-foreground break-words">{c.rotulo}</dt>
                        <dd className="tabular break-words">{l[c.chave] ?? '—'}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
