import {
  ROTULO_EVENTO_CHAMADO,
  ROTULO_URGENCIA,
  URGENCIAS,
  type PainelDoGestor,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { BadgeStatus, Urgencia } from '@/components/chamados/marcadores';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { tem, useSessao } from '@/lib/sessao';
import { cn, formatarData, formatarDataHora, formatarMinutos } from '@/lib/utils';

/**
 * The manager dashboard (stage 6): the four numbers, the general queue by risk, the load per technician, the health of each customer,
 * the pauses and the last hour. Everything is counted by the server; the screen only draws it.
 */
export function PainelDoGestorTela() {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'ver_relatorios') : false;
  const q = useQuery({
    queryKey: ['painel-gestor'],
    queryFn: () => api<PainelDoGestor>('/api/painel/gestor'),
    enabled: pode,
    // The queue changes all day: look again every minute while the panel is open.
    refetchInterval: 60_000,
  });
  if (!pode) return null;
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const p = q.data;
  return (
    <div className="flex flex-col gap-6">
      <Indicadores i={p.indicadores} />
      <FilaGeral linhas={p.filaGeral} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <CargaPorTecnico linhas={p.cargaPorTecnico} />
        <Pausas linhas={p.pausas} alertaHoras={p.pausaAlertaHoras} />
      </div>
      <SaudeDosClientes linhas={p.saudePorCliente} />
      <EquipamentosNaLoja e={p.equipamentosNaLoja} />
      <ArtigosParaRevisar a={p.artigosParaRevisar} />
      <AtividadeRecente linhas={p.atividadeRecente} />
    </div>
  );
}

/** How many rows each long list shows on the panel: the rest is one click away (the queue) or not needed (the last hour). */
const LINHAS_NA_TELA = 10;

function Secao({ id, titulo, children }: { id: string; titulo: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h2 id={id} className="font-semibold">
        {titulo}
      </h2>
      {children}
    </section>
  );
}

function Numero({ rotulo, valor, alerta }: { rotulo: string; valor: number; alerta?: boolean }) {
  const aceso = alerta && valor > 0;
  return (
    <div className="rounded-card border border-border p-3">
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p
        className={cn(
          'tabular flex items-center gap-1.5 text-2xl font-semibold',
          aceso && 'text-destructive',
        )}
      >
        {aceso && <AlertTriangle className="size-5" aria-hidden />}
        {valor}
      </p>
    </div>
  );
}

function Indicadores({ i }: { i: PainelDoGestor['indicadores'] }) {
  return (
    <Secao id="painel-indicadores" titulo="Chamados">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Numero rotulo="Abertos" valor={i.abertos} />
        <Numero rotulo="Sem responsável" valor={i.semResponsavel} alerta />
        <Numero rotulo="Atrasados no prazo" valor={i.atrasados} alerta />
        <Numero rotulo="Resolvidos no mês" valor={i.resolvidosNoMes} />
      </div>
    </Secao>
  );
}

function FilaGeral({ linhas }: { linhas: PainelDoGestor['filaGeral'] }) {
  return (
    <Secao id="painel-fila" titulo="Fila geral, do maior risco para o menor">
      {linhas.length === 0 ? (
        <Vazio titulo="Nenhum chamado em aberto." />
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
          {linhas.slice(0, LINHAS_NA_TELA).map((l) => (
            <li key={l.id} className="p-3">
              <Link
                to={`/chamados/${l.id}`}
                className="flex flex-col gap-1 no-underline hover:underline"
              >
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="tabular text-xs text-muted-foreground">
                    {l.codigoCliente}-{l.numero}
                  </span>
                  <Urgencia urgencia={l.urgencia} />
                  <BadgeStatus status={l.status} atrasado={l.atrasado} />
                </span>
                <span className="font-medium break-words">{l.titulo}</span>
                <span className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                  <span className="break-words">{l.cliente}</span>
                  <span className={cn(!l.responsavel && 'font-semibold text-foreground')}>
                    {l.responsavel ?? 'Sem responsável'}
                  </span>
                  {l.minutosSemAtendimento !== null && (
                    <span className={cn(l.atrasado && 'font-semibold text-destructive')}>
                      Sem atendimento há {formatarMinutos(l.minutosSemAtendimento)}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {linhas.length > LINHAS_NA_TELA && (
        <p className="text-sm">
          Mostrando os {LINHAS_NA_TELA} de maior risco. <Link to="/fila">Ver a fila completa</Link>
        </p>
      )}
    </Secao>
  );
}

function CargaPorTecnico({ linhas }: { linhas: PainelDoGestor['cargaPorTecnico'] }) {
  return (
    <Secao id="painel-carga" titulo="Carga por técnico">
      {linhas.length === 0 ? (
        <Vazio titulo="Nenhum técnico ativo." />
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
          {linhas.map((t) => (
            <li
              key={t.id}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-3"
            >
              <span className="font-medium break-words">{t.nome}</span>
              <span className="tabular flex flex-wrap gap-x-4 text-sm">
                <span>{t.abertos} em aberto</span>
                <span className={cn(t.atrasados > 0 && 'font-semibold text-destructive')}>
                  {t.atrasados} atrasados
                </span>
                <span className="text-muted-foreground">
                  {t.resolvidosNaSemana} resolvidos na semana
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}

function Pausas({
  linhas,
  alertaHoras,
}: {
  linhas: PainelDoGestor['pausas'];
  alertaHoras: number;
}) {
  return (
    <Secao id="painel-pausas" titulo="Chamados esperando alguém">
      {linhas.length === 0 ? (
        <Vazio titulo="Nenhum chamado em pausa." />
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            O tempo parado não conta no prazo. Acima de {alertaHoras} horas aparece o alerta.
          </p>
          <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
            {linhas.map((l) => (
              <li key={l.id} className="p-3">
                <Link
                  to={`/chamados/${l.id}`}
                  className="flex flex-col gap-1 no-underline hover:underline"
                >
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="tabular text-xs text-muted-foreground">
                      {l.codigoCliente}-{l.numero}
                    </span>
                    <BadgeStatus status={l.status} />
                  </span>
                  <span className="font-medium break-words">{l.titulo}</span>
                  <span
                    className={cn(
                      'flex items-center gap-1 text-xs',
                      l.acimaDoPrazo ? 'font-semibold text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {l.acimaDoPrazo && <AlertTriangle className="size-3" aria-hidden />}
                    Parado há {formatarMinutos(l.minutosParado)}
                    {l.acimaDoPrazo && ' · acima do prazo'}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </Secao>
  );
}

function SaudeDosClientes({ linhas }: { linhas: PainelDoGestor['saudePorCliente'] }) {
  return (
    <Secao id="painel-saude" titulo="Saúde dos clientes, neste mês">
      {linhas.length === 0 ? (
        <Vazio titulo="Nenhum chamado aberto neste mês." />
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {linhas.map((s) => (
            <li key={s.clienteId} className="rounded-card border border-border p-3">
              <Link
                to={`/clientes/${s.clienteId}`}
                className="font-medium break-words no-underline hover:underline"
              >
                {s.cliente}
              </Link>
              {s.destaqueCriticos && (
                <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-destructive">
                  <AlertTriangle className="size-3" aria-hidden />
                  Declara quase tudo como crítico ({s.urgenciasDeclaradas.critica} de{' '}
                  {s.chamadosNoMes})
                </p>
              )}
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Chamados</dt>
                <dd className="tabular text-right">{s.chamadosNoMes}</dd>
                <dt className="text-muted-foreground">Resolvidos</dt>
                <dd className="tabular text-right">{s.resolvidosNoMes}</dd>
                <dt className="text-muted-foreground">Tempo médio (expediente)</dt>
                <dd className="tabular text-right">
                  {s.minutosMediosDeResolucao === null
                    ? '—'
                    : formatarMinutos(s.minutosMediosDeResolucao)}
                </dd>
                <dt className="text-muted-foreground">Reabertos</dt>
                <dd className="tabular text-right">{s.reabertos}</dd>
              </dl>
              <p className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                {URGENCIAS.map((u) => (
                  <span key={u}>
                    {ROTULO_URGENCIA[u]}:{' '}
                    <span className="tabular">{s.urgenciasDeclaradas[u]}</span>
                  </span>
                ))}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}

function EquipamentosNaLoja({ e }: { e: PainelDoGestor['equipamentosNaLoja'] }) {
  return (
    <Secao id="painel-equipamentos" titulo="Equipamentos de clientes em posse da loja">
      {e.total === 0 ? (
        <Vazio titulo="Nenhum equipamento de cliente na loja." />
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {e.total === 1 ? '1 equipamento entrou' : `${e.total} equipamentos entraram`} e ainda
            não saíram. Os mais antigos primeiro.
          </p>
          <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
            {e.itens.map((i) => (
              <li key={i.id} className="flex flex-col gap-0.5 p-3">
                <Link to={`/chamados/${i.chamadoId}`} className="font-medium break-words">
                  {i.descricao}
                </Link>
                <span className="text-xs text-muted-foreground break-words">
                  {i.cliente} · chamado {i.chamadoNumero} · na loja há{' '}
                  {formatarMinutos(i.minutosNaLoja)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Secao>
  );
}

function ArtigosParaRevisar({ a }: { a: PainelDoGestor['artigosParaRevisar'] }) {
  return (
    <Secao id="painel-artigos" titulo="Artigos para revisar">
      {a.total === 0 ? (
        <Vazio titulo="Nenhum artigo esperando revisão." />
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {a.total === 1 ? '1 artigo está' : `${a.total} artigos estão`} sem revisão há mais de
            seis meses. O responsável de cada um deve ler e confirmar que ainda está certo.
          </p>
          <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
            {a.itens.map((i) => (
              <li key={i.id} className="flex flex-wrap items-baseline justify-between gap-x-3 p-3">
                <Link to={`/artigos/${i.id}`} className="font-medium break-words">
                  {i.titulo}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {i.responsavel} · última revisão {formatarData(i.ultimaRevisaoEm)}
                </span>
              </li>
            ))}
          </ul>
          {a.total > a.itens.length && (
            <p className="text-sm">
              <Link to="/artigos">Ver todos na base de conhecimento</Link>
            </p>
          )}
        </>
      )}
    </Secao>
  );
}

function AtividadeRecente({ linhas }: { linhas: PainelDoGestor['atividadeRecente'] }) {
  return (
    <Secao id="painel-atividade" titulo="Última hora">
      {linhas.length === 0 ? (
        <Vazio titulo="Nada aconteceu na última hora." />
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
          {linhas.slice(0, LINHAS_NA_TELA).map((a, i) => (
            <li key={`${a.em}-${i}`} className="flex flex-col gap-0.5 p-3 text-sm">
              <span className="break-words">
                <span className="font-medium">{ROTULO_EVENTO_CHAMADO[a.tipo]}</span>
                <span className="text-muted-foreground">
                  {' '}
                  · {a.codigoCliente}-{a.numero}
                </span>
              </span>
              <span className="tabular text-xs text-muted-foreground">
                {formatarDataHora(a.em)} · {a.autor ?? 'Sistema'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}
