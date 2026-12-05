import { ROTULO_VEREDITO, VEREDITOS_DE_UPGRADE } from '@glpi/shared';
import { estadoDoAgente } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { EstadoDaMaquina, tempoDesde } from '@/components/maquinas/estado';
import { ordenar, passaSituacao, type Ordem, type Situacao } from '@/components/maquinas/lista-ordem';
import { BarraDoLote } from '@/components/maquinas/lote-msinfo';
import { BadgeNota, MaquinasQueMaisPrecisam } from '@/components/maquinas/nota';
import { Button } from '@/components/ui/button';
import { classeInput } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { formatarDataPortal } from '@/lib/utils';
import type { ClienteDetalhe, MaquinaResumo } from '@/lib/tipos';

/** Value of the version filter for the machines that have no agent. */
const SEM_AGENTE = '__sem_agente';

/** "0.9.0" before "0.16.0": versions compared by number, newest first. */
function maisNovaPrimeiro(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** "3 máquinas · 2 online": the line that sums up a group. */
function resumoDe(lista: MaquinaResumo[]): string {
  const ativas = lista.filter((m) => m.ativo && !m.pendenteAprovacao);
  const online = ativas.filter(
    (m) => estadoDoAgente(m.statusAgente, m.ultimoContatoEm) === 'online',
  ).length;
  const aguardando = lista.filter((m) => m.pendenteAprovacao && m.ativo).length;
  return [
    `${lista.length} ${lista.length === 1 ? 'máquina' : 'máquinas'}`,
    `${online} online`,
    aguardando > 0 ? `${aguardando} aguardando aprovação` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The box of a group (a unit or a sector): marks, or unmarks, every machine of the group that can answer (David, 2026-11-06). It is half
 * marked while only some of them are. It sits inside the title of the unit, and a click on it does not fold the unit.
 */
function CaixaDoGrupo({
  rotulo,
  maquinas,
  marcadas,
  aoMudar,
}: {
  rotulo: string;
  maquinas: MaquinaResumo[];
  marcadas: Set<string>;
  aoMudar: (maquinas: MaquinaResumo[], marcar: boolean) => void;
}) {
  const marcaveis = maquinas.filter((m) => m.ativo && !m.pendenteAprovacao);
  if (marcaveis.length === 0) return null;
  const n = marcaveis.filter((m) => marcadas.has(m.id)).length;
  return (
    <input
      type="checkbox"
      aria-label={rotulo}
      checked={n === marcaveis.length}
      ref={(el) => {
        if (el) el.indeterminate = n > 0 && n < marcaveis.length;
      }}
      onChange={(e) => aoMudar(marcaveis, e.target.checked)}
      onClick={(e) => e.stopPropagation()}
      className="mr-2 size-4 shrink-0 translate-y-0.5 accent-primary"
    />
  );
}

function Linha({
  m,
  marcavel,
  marcada,
  aoMarcar,
}: {
  m: MaquinaResumo;
  marcavel: boolean;
  marcada: boolean;
  aoMarcar: (marcar: boolean) => void;
}) {
  return (
    <li className="flex items-stretch">
      {marcavel && (
        <label className="flex min-w-11 shrink-0 cursor-pointer items-center justify-center hover:bg-surface">
          <input
            type="checkbox"
            checked={marcada}
            onChange={(e) => aoMarcar(e.target.checked)}
            aria-label={`Marcar ${m.nome}`}
          />
        </label>
      )}
      <Link
        to={`/maquinas/${m.id}`}
        className="min-w-0 flex-1 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2 no-underline hover:bg-surface md:grid-cols-[minmax(0,2fr)_minmax(0,1.6fr)_8.5rem_minmax(0,12rem)_1rem]"
      >
        <span className="min-w-0">
          <span className="block truncate font-medium">
            {m.nome}
            {!m.ativo && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">(desativada)</span>
            )}
            {m.agenteLegado && (
              <span className="ml-2 rounded-control bg-surface px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                Windows antigo
              </span>
            )}
          </span>
          {(m.usuarioAtual || m.versaoAgente || m.cadastradaEm) && (
            <span className="block truncate text-xs text-muted-foreground">
              {[
                m.usuarioAtual,
                m.versaoAgente ? `agente ${m.versaoAgente}` : null,
                m.cadastradaEm ? `cadastrada em ${formatarDataPortal(m.cadastradaEm)}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </span>
        <span
          className={`order-3 col-span-2 min-w-0 truncate text-xs text-muted-foreground md:order-none md:col-span-1 md:text-sm ${m.sistemaOperacional ? '' : 'hidden md:block'}`}
        >
          {m.sistemaOperacional ?? '—'}
        </span>
        <span
          className={`order-4 col-span-2 font-mono text-xs text-muted-foreground md:order-none md:col-span-1 md:text-sm ${m.ipInterno ? '' : 'hidden md:block'}`}
        >
          {m.ipInterno ?? '—'}
        </span>
        <span className="order-2 col-span-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 justify-self-start md:order-none md:col-span-1 md:justify-self-start">
          {m.nota != null && m.faixa && <BadgeNota nome={m.nome} nota={m.nota} faixa={m.faixa} />}
          {m.veredito && m.veredito !== 'vale_a_pena_manter' && (
            <span className="rounded-control bg-surface px-1.5 py-0.5 text-xs text-muted-foreground">
              {ROTULO_VEREDITO[m.veredito]}
            </span>
          )}
          <EstadoDaMaquina
            statusAgente={m.statusAgente}
            ultimoContatoEm={m.ultimoContatoEm}
            aguardandoAprovacao={m.pendenteAprovacao && m.ativo}
          />
          {m.statusAgente === 'com_agente' && !m.pendenteAprovacao && (
            <span className="hidden text-xs text-muted-foreground md:inline">
              {tempoDesde(m.ultimoContatoEm)}
            </span>
          )}
        </span>
        <ChevronRight className="hidden size-4 text-muted-foreground md:block" aria-hidden />
      </Link>
    </li>
  );
}

/** Column titles of the table: only where there is a table (wide screens). */
function Titulos() {
  return (
    <div
      aria-hidden
      className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1.6fr)_8.5rem_minmax(0,12rem)_1rem] gap-x-3 border-b border-border bg-surface px-3 py-1.5 text-xs font-medium text-muted-foreground md:grid"
    >
      <span>Máquina</span>
      <span>Sistema</span>
      <span>IP</span>
      <span>Situação</span>
      <span />
    </div>
  );
}

/**
 * The machines of a customer, grouped by unit and, inside the unit, by sector. Each unit opens and closes by itself (plain
 * HTML, no animation) and says how many machines it has and how many are online. A filter by name, IP, system or user helps
 * when there are many.
 */
export function MaquinasAgrupadas({
  cliente,
  podeCadastrar,
  podePedirLote = false,
  podeDesativar = false,
  podeOrcar = false,
  aoNova,
}: {
  cliente: ClienteDetalhe;
  podeCadastrar: boolean;
  /** Who may ask for actions: sees the check boxes and the bar of the batch. */
  podePedirLote?: boolean;
  /** Who may register machines: sees the check boxes and the button to deactivate the marked ones. */
  podeDesativar?: boolean;
  /** Who may make upgrade quotes: sees the check boxes and "Fazer orçamento". */
  podeOrcar?: boolean;
  aoNova: () => void;
}) {
  const [inativas, setInativas] = useState(false);
  const [filtro, setFiltro] = useState('');
  const [soLegado, setSoLegado] = useState(false);
  const [versao, setVersao] = useState('');
  const [upgrade, setUpgrade] = useState('');
  const [situacao, setSituacao] = useState<Situacao>('');
  const [ordem, setOrdem] = useState<Ordem>('nome');
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const podeMarcar = podePedirLote || podeDesativar || podeOrcar;
  const q = useQuery({
    queryKey: ['maquinas', cliente.id, inativas],
    queryFn: () =>
      api<MaquinaResumo[]>(`/api/maquinas?clienteId=${cliente.id}${inativas ? '&inativas=1' : ''}`),
  });

  // The agent versions that exist in this customer (David, 2026-11-07), to find the machines still on an old one. Team only: the field
  // does not come for a customer user.
  const versoes = useMemo(() => {
    const lista = (q.data ?? []).map((m) => m.versaoAgente).filter((v): v is string => !!v);
    return [...new Set(lista)].sort(maisNovaPrimeiro);
  }, [q.data]);
  const mostraVersoes = !!q.data?.some((m) => m.versaoAgente !== undefined);

  const grupos = useMemo(() => {
    const texto = filtro.trim().toLowerCase();
    // The machines that wait for approval have their own block above (with Aprovar and Recusar): not repeated here.
    const todas = ordenar(q.data ?? [], ordem).filter(
      (m) =>
        !(m.pendenteAprovacao && m.ativo) &&
        passaSituacao(m, situacao) &&
        (!soLegado || m.agenteLegado === true) &&
        (!versao || (versao === SEM_AGENTE ? m.versaoAgente == null : m.versaoAgente === versao)) &&
        (!upgrade ||
          (upgrade === 'memoria_soldada'
            ? m.memoriaSoldada === true
            : upgrade === 'sem_slot_livre'
              ? m.slotsLivres === 0
              : m.veredito === upgrade)) &&
        (!texto ||
          [m.nome, m.ipInterno, m.sistemaOperacional, m.usuarioAtual, m.setor]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(texto))),
    );
    return cliente.unidades
      .map((u) => {
        const daUnidade = todas.filter((m) => m.unidadeId === u.id);
        const setores = [
          ...u.setores
            .map((s) => ({
              id: s.id as string | null,
              nome: s.nome,
              maquinas: daUnidade.filter((m) => m.setorId === s.id),
            }))
            .filter((s) => s.maquinas.length > 0),
        ];
        const semSetor = daUnidade.filter((m) => !m.setorId);
        if (semSetor.length > 0)
          setores.unshift({ id: null, nome: 'Sem setor', maquinas: semSetor });
        return { unidade: u, maquinas: daUnidade, setores };
      })
      .filter((g) => g.maquinas.length > 0 || (!texto && g.unidade.ativo));
  }, [q.data, cliente.unidades, filtro, soLegado, versao, upgrade, situacao, ordem]);

  // Only machines that can answer (active, approved) can be marked; the marks that are no longer on the list are dropped.
  const marcaveis = useMemo(
    () => grupos.flatMap((g) => g.maquinas).filter((m) => m.ativo && !m.pendenteAprovacao),
    [grupos],
  );
  const selecionadas = marcaveis.filter((m) => marcadas.has(m.id));
  const alternarGrupo = (lista: MaquinaResumo[], marcar: boolean) =>
    setMarcadas((antes) => {
      const depois = new Set(antes);
      for (const m of lista) {
        if (marcar) depois.add(m.id);
        else depois.delete(m.id);
      }
      return depois;
    });
  const alternar = (id: string, marcar: boolean) =>
    setMarcadas((antes) => {
      const depois = new Set(antes);
      if (marcar) depois.add(id);
      else depois.delete(id);
      return depois;
    });

  return (
    <section className="rounded-card border border-border p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Máquinas</h2>
          {q.data && <p className="text-xs text-muted-foreground">{resumoDe(q.data)}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {podeMarcar && marcaveis.length > 0 && (
            <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={selecionadas.length === marcaveis.length}
                ref={(el) => {
                  if (el)
                    el.indeterminate =
                      selecionadas.length > 0 && selecionadas.length < marcaveis.length;
                }}
                onChange={(e) =>
                  setMarcadas(e.target.checked ? new Set(marcaveis.map((m) => m.id)) : new Set())
                }
              />
              Selecionar todas
            </label>
          )}
          {q.data?.some((m) => m.agenteLegado) && (
            <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={soLegado}
                onChange={(e) => setSoLegado(e.target.checked)}
              />
              Só Windows antigo
            </label>
          )}
          {mostraVersoes && (
            <label className="flex min-h-9 items-center gap-2 text-sm">
              Situação
              <select
                value={situacao}
                onChange={(e) => setSituacao(e.target.value as Situacao)}
                className={`${classeInput} w-auto`}
              >
                <option value="">Todas</option>
                <option value="online">Online</option>
                <option value="offline">Offline</option>
                <option value="sem_agente">Sem agente</option>
              </select>
            </label>
          )}
          {mostraVersoes && (
            <label className="flex min-h-9 items-center gap-2 text-sm">
              Ordenar por
              <select
                value={ordem}
                onChange={(e) => setOrdem(e.target.value as Ordem)}
                className={`${classeInput} w-auto`}
              >
                <option value="nome">Nome (A a Z)</option>
                <option value="recentes">Últimas adicionadas</option>
                <option value="contato">Contato mais recente</option>
                <option value="sem_contato">Sem contato há mais tempo</option>
              </select>
            </label>
          )}
          {mostraVersoes && (
            <label className="flex min-h-9 items-center gap-2 text-sm">
              Versão do agente
              <select
                value={versao}
                onChange={(e) => setVersao(e.target.value)}
                className={`${classeInput} w-auto`}
              >
                <option value="">Todas</option>
                {versoes.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
                <option value={SEM_AGENTE}>Sem agente</option>
              </select>
            </label>
          )}
          {mostraVersoes && (
            <label className="flex min-h-9 items-center gap-2 text-sm">
              Upgrade
              <select
                value={upgrade}
                onChange={(e) => setUpgrade(e.target.value)}
                className={`${classeInput} w-auto`}
              >
                <option value="">Todas</option>
                {VEREDITOS_DE_UPGRADE.map((v) => (
                  <option key={v} value={v}>
                    {ROTULO_VEREDITO[v]}
                  </option>
                ))}
                <option value="memoria_soldada">Memória soldada</option>
                <option value="sem_slot_livre">Sem slot de memória livre</option>
              </select>
            </label>
          )}
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={inativas}
              onChange={(e) => setInativas(e.target.checked)}
            />
            Mostrar desativadas
          </label>
          {podeCadastrar && (
            <Button tamanho="pequeno" onClick={aoNova}>
              <Plus className="size-4" aria-hidden />
              Nova máquina
            </Button>
          )}
        </div>
      </div>

      {q.data && q.data.length > 6 && (
        <div className="mb-3">
          <label htmlFor="filtro-maquinas" className="sr-only">
            Filtrar máquinas
          </label>
          <input
            id="filtro-maquinas"
            type="search"
            placeholder="Filtrar por nome, IP, sistema ou usuário"
            value={filtro}
            onChange={(e) => setFiltro(e.target.value)}
            className={`${classeInput} sm:max-w-sm`}
          />
        </div>
      )}

      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.length === 0 && <Vazio titulo="Nenhuma máquina cadastrada" />}
      {q.data && <MaquinasQueMaisPrecisam maquinas={q.data} />}
      {q.data && q.data.length > 0 && grupos.length === 0 && (
        <p className="text-muted-foreground">Nenhuma máquina combina com o filtro.</p>
      )}

      <div className="flex flex-col gap-3">
        {grupos.map((g) => (
          <details key={g.unidade.id} open className="rounded-card border border-border">
            <summary className="flex cursor-pointer flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2 marker:text-muted-foreground">
              <span className="font-medium">
                {podeMarcar && (
                  <CaixaDoGrupo
                    rotulo={`Marcar todas as máquinas da unidade ${g.unidade.nome}`}
                    maquinas={g.maquinas}
                    marcadas={marcadas}
                    aoMudar={alternarGrupo}
                  />
                )}
                {g.unidade.nome}
                {!g.unidade.ativo && (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    (desativada)
                  </span>
                )}
              </span>
              <span className="text-xs text-muted-foreground">{resumoDe(g.maquinas)}</span>
            </summary>
            {g.maquinas.length === 0 ? (
              <p className="border-t border-border px-3 py-2 text-muted-foreground">
                Nenhuma máquina nesta unidade.
              </p>
            ) : (
              <div className="border-t border-border">
                <Titulos />
                {g.setores.map((s) => (
                  <div key={s.id ?? 'sem-setor'}>
                    {(g.setores.length > 1 || s.id !== null) && (
                      <h3 className="border-b border-border bg-surface px-3 py-1 text-xs font-semibold text-muted-foreground">
                        {podeMarcar && (
                          <CaixaDoGrupo
                            rotulo={
                              s.id
                                ? `Marcar todas as máquinas do setor ${s.nome}`
                                : `Marcar todas as máquinas sem setor da unidade ${g.unidade.nome}`
                            }
                            maquinas={s.maquinas}
                            marcadas={marcadas}
                            aoMudar={alternarGrupo}
                          />
                        )}
                        {s.nome} <span className="font-normal">({s.maquinas.length})</span>
                      </h3>
                    )}
                    <ul className="flex flex-col divide-y divide-border">
                      {s.maquinas.map((m) => (
                        <Linha
                          key={m.id}
                          m={m}
                          marcavel={podeMarcar && m.ativo && !m.pendenteAprovacao}
                          marcada={marcadas.has(m.id)}
                          aoMarcar={(marcar) => alternar(m.id, marcar)}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </details>
        ))}
      </div>

      {podeMarcar && (
        <BarraDoLote
          marcadas={selecionadas}
          aoLimpar={() => setMarcadas(new Set())}
          podeGerar={podePedirLote}
          podeDesativar={podeDesativar}
          podeOrcar={podeOrcar}
        />
      )}
    </section>
  );
}
