import {
  ACOES_AGENDAVEIS,
  DIAS_DA_SEMANA,
  JANELA_MAXIMA_HORAS,
  JANELA_PADRAO_HORAS,
  REPETICOES,
  ROTULO_ACAO_REMOTA,
  ROTULO_ESTADO_ACAO,
  ROTULO_MOTIVO_DA_EXECUCAO,
  ROTULO_REPETICAO,
  descreverQuando,
  type AcaoAgendavel,
  type AgendamentoDoCliente,
  type AlvoDoAgendamento,
  type OcorrenciaDoAgendamento,
  type Repeticao,
  type ResumoDaOcorrencia,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, Pause, Play, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo, Selecao } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { ClienteDetalhe, MaquinaResumo } from '@/lib/tipos';
import { formatarDataHora } from '@/lib/utils';

// "Ações agendadas" of a customer (David, 2026-11-14; docs/superpowers/specs/2026-11-14-agendar-acoes-design.md): the team marks a reading or
// repair action for the night or for the month; the server asks it on the machines that are online, inside a window, and this section shows
// what ran, what is still running and what did not (machine off, refused). Only the actions that already go in a batch can be scheduled.

function resumoEmTexto(r: ResumoDaOcorrencia): string {
  const partes = [
    r.concluidas > 0 && `${r.concluidas} concluída${r.concluidas > 1 ? 's' : ''}`,
    r.emAndamento > 0 && `${r.emAndamento} em andamento`,
    r.falhas > 0 && `${r.falhas} com problema`,
    r.recusadas > 0 && `${r.recusadas} recusada${r.recusadas > 1 ? 's' : ''}`,
    r.puladas > 0 &&
      `${r.puladas} pulada${r.puladas > 1 ? 's' : ''} (desligada${r.puladas > 1 ? 's' : ''})`,
  ].filter(Boolean);
  const quando = formatarDataHora(r.previstaEm);
  return partes.length > 0
    ? `Última (${quando}): ${partes.join(', ')}.`
    : `Última (${quando}): nenhuma máquina online ainda.`;
}

function Resultados({ agendamentoId }: { agendamentoId: string }) {
  const q = useQuery({
    queryKey: ['agendamento-ocorrencias', agendamentoId],
    queryFn: () => api<OcorrenciaDoAgendamento[]>(`/api/agendamentos/${agendamentoId}/ocorrencias`),
    refetchInterval: 30_000,
  });
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  if (q.data.length === 0) {
    return <p className="text-sm text-muted-foreground">Ainda não rodou nenhuma vez.</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      {q.data.map((o) => (
        <section key={o.id} aria-label={`Rodada de ${formatarDataHora(o.previstaEm)}`}>
          <h4 className="text-sm font-semibold">
            {formatarDataHora(o.previstaEm)}
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {o.fechada ? 'janela encerrada' : `aberta até ${formatarDataHora(o.fechaEm)}`}
            </span>
          </h4>
          {o.execucoes.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma máquina online ainda.</p>
          ) : (
            <ul className="mt-1 flex flex-col divide-y divide-border rounded-control border border-border bg-surface">
              {o.execucoes.map((e) => (
                <li
                  key={e.maquinaId}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 px-3 py-1.5 text-sm"
                >
                  <span className="min-w-0 break-words font-medium">{e.maquina ?? 'Máquina'}</span>
                  <span className="text-muted-foreground">
                    {e.resultado === 'pedida'
                      ? e.estado
                        ? ROTULO_ESTADO_ACAO[e.estado]
                        : 'Pedida'
                      : (ROTULO_MOTIVO_DA_EXECUCAO[e.motivo ?? ''] ??
                        (e.resultado === 'pulada' ? 'Pulada' : 'Recusada'))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

function CartaoDoAgendamento({ a, clienteId }: { a: AgendamentoDoCliente; clienteId: string }) {
  const [aberto, setAberto] = useState(false);
  const [apagando, setApagando] = useState(false);
  const atualizar = [['agendamentos', clienteId]];
  const alternar = useEnvio(
    (ativo: boolean) => api(`/api/agendamentos/${a.id}/ativo`, { metodo: 'PUT', corpo: { ativo } }),
    atualizar,
  );
  const apagar = useEnvio(
    () => api(`/api/agendamentos/${a.id}`, { metodo: 'DELETE' }),
    atualizar,
    () => setApagando(false),
  );
  const nome = a.nome ?? ROTULO_ACAO_REMOTA[a.acao];
  const estado = a.concluido ? 'Concluído' : a.ativo ? null : 'Pausado';

  return (
    <li className="rounded-card border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-60">
          <p className="break-words font-medium">
            {nome}
            {estado && (
              <span className="ml-2 rounded-control border border-border px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                {estado}
              </span>
            )}
          </p>
          {a.nome && <p className="text-sm text-muted-foreground">{ROTULO_ACAO_REMOTA[a.acao]}</p>}
          <p className="text-sm">
            {descreverQuando(a)} · janela de {a.janelaHoras} h ·{' '}
            {a.alvo === 'todas'
              ? 'todas as máquinas do cliente'
              : `${a.maquinaIds.length} ${a.maquinaIds.length === 1 ? 'máquina escolhida' : 'máquinas escolhidas'}`}
          </p>
          {a.ativo && a.proximaEm && (
            <p className="text-sm text-muted-foreground">
              Próxima: {formatarDataHora(a.proximaEm)}
            </p>
          )}
          {a.ultima && <p className="text-sm text-muted-foreground">{resumoEmTexto(a.ultima)}</p>}
          {a.criadoPor && (
            <p className="text-xs text-muted-foreground">
              Criado por {a.criadoPor} em {formatarDataHora(a.criadoEm)}. Os pedidos saem no nome
              dele.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variante="secundario" tamanho="pequeno" onClick={() => setAberto((v) => !v)}>
            {aberto ? 'Esconder resultados' : 'Ver resultados'}
          </Button>
          {!a.concluido && (
            <Button
              variante="secundario"
              tamanho="pequeno"
              carregando={alternar.isPending}
              onClick={() => {
                alternar.reset();
                alternar.mutate(!a.ativo);
              }}
            >
              {a.ativo ? (
                <>
                  <Pause className="size-3.5" aria-hidden />
                  Pausar
                </>
              ) : (
                <>
                  <Play className="size-3.5" aria-hidden />
                  Retomar
                </>
              )}
            </Button>
          )}
          <Button
            variante="destrutivo"
            tamanho="pequeno"
            onClick={() => {
              apagar.reset();
              setApagando(true);
            }}
          >
            <Trash2 className="size-3.5" aria-hidden />
            Apagar
          </Button>
        </div>
      </div>
      {alternar.erroGeral && (
        <p className="mt-2 text-destructive">{mensagemDeErro(alternar.erroGeral)}</p>
      )}
      {aberto && (
        <div className="mt-3 border-t border-border pt-3">
          <Resultados agendamentoId={a.id} />
        </div>
      )}

      <Dialogo
        aberto={apagando}
        aoFechar={() => setApagando(false)}
        titulo="Apagar este agendamento?"
      >
        <div className="flex flex-col gap-4">
          <p>
            <strong className="break-words">{nome}</strong> deixa de rodar. O que já rodou continua
            registrado no histórico das máquinas.
          </p>
          {apagar.erroGeral && <Alerta tipo="erro">{mensagemDeErro(apagar.erroGeral)}</Alerta>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variante="secundario" onClick={() => setApagando(false)}>
              Cancelar
            </Button>
            <Button
              variante="destrutivo"
              carregando={apagar.isPending}
              onClick={() => apagar.mutate(undefined)}
            >
              Apagar o agendamento
            </Button>
          </div>
        </div>
      </Dialogo>
    </li>
  );
}

const amanha = () => {
  const d = new Date(Date.now() + 86_400_000);
  const dois = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
};

function NovoAgendamento({
  cliente,
  aberto,
  aoFechar,
}: {
  cliente: ClienteDetalhe;
  aberto: boolean;
  aoFechar: () => void;
}) {
  const [nome, setNome] = useState('');
  const [acao, setAcao] = useState<AcaoAgendavel>('correcao_rapida');
  const [repeticao, setRepeticao] = useState<Repeticao>('diaria');
  const [hora, setHora] = useState('22:00');
  const [data, setData] = useState(amanha);
  const [diaSemana, setDiaSemana] = useState(1);
  const [diaMes, setDiaMes] = useState(1);
  const [janela, setJanela] = useState(JANELA_PADRAO_HORAS);
  const [alvo, setAlvo] = useState<AlvoDoAgendamento>('todas');
  const [escolhidas, setEscolhidas] = useState<string[]>([]);

  /** Back to the starting values, so the next schedule does not inherit the last one. */
  const reiniciar = () => {
    setNome('');
    setAcao('correcao_rapida');
    setRepeticao('diaria');
    setHora('22:00');
    setData(amanha());
    setDiaSemana(1);
    setDiaMes(1);
    setJanela(JANELA_PADRAO_HORAS);
    setAlvo('todas');
    setEscolhidas([]);
  };

  const maquinas = useQuery({
    queryKey: ['maquinas-do-agendamento', cliente.id],
    queryFn: () => api<MaquinaResumo[]>(`/api/maquinas?clienteId=${cliente.id}`),
    enabled: aberto && alvo === 'selecionadas',
  });
  const elegiveis = (maquinas.data ?? []).filter(
    (m) => m.ativo && !m.pendenteAprovacao && !m.agenteLegado,
  );

  const criar = useEnvio(
    () =>
      api<{ id: string }>(`/api/clientes/${cliente.id}/agendamentos`, {
        corpo: {
          ...(nome.trim() ? { nome: nome.trim() } : {}),
          acao,
          alvo,
          ...(alvo === 'selecionadas' ? { maquinaIds: escolhidas } : {}),
          repeticao,
          hora,
          ...(repeticao === 'uma_vez' ? { dataInicial: data } : {}),
          ...(repeticao === 'semanal' ? { diaDaSemana: diaSemana } : {}),
          ...(repeticao === 'mensal' ? { diaDoMes: diaMes } : {}),
          janelaHoras: janela,
        },
      }),
    [['agendamentos', cliente.id]],
    () => {
      reiniciar();
      aoFechar();
    },
  );

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    criar.mutate(undefined);
  };

  return (
    <Dialogo
      aberto={aberto}
      aoFechar={() => {
        criar.reset();
        aoFechar();
      }}
      titulo="Agendar uma ação"
    >
      <form onSubmit={enviar} className="flex flex-col gap-4">
        <Campo
          rotulo="Nome (opcional)"
          value={nome}
          maxLength={100}
          onChange={(e) => setNome(e.target.value)}
          erro={criar.campos.nome}
          placeholder="Limpeza da madrugada"
        />
        <Selecao
          rotulo="O que fazer"
          value={acao}
          onChange={(e) => setAcao(e.target.value as AcaoAgendavel)}
          erro={criar.campos.acao}
        >
          {ACOES_AGENDAVEIS.map((a) => (
            <option key={a} value={a}>
              {ROTULO_ACAO_REMOTA[a]}
            </option>
          ))}
        </Selecao>
        <div className="grid gap-4 sm:grid-cols-2">
          <Selecao
            rotulo="Quando repetir"
            value={repeticao}
            onChange={(e) => setRepeticao(e.target.value as Repeticao)}
          >
            {REPETICOES.map((r) => (
              <option key={r} value={r}>
                {ROTULO_REPETICAO[r]}
              </option>
            ))}
          </Selecao>
          <Campo
            rotulo="Hora"
            type="time"
            value={hora}
            required
            onChange={(e) => setHora(e.target.value)}
            erro={criar.campos.hora}
            ajuda="Horário de Brasília."
          />
        </div>
        {repeticao === 'uma_vez' && (
          <Campo
            rotulo="Dia"
            type="date"
            value={data}
            required
            min={amanha()}
            onChange={(e) => setData(e.target.value)}
            erro={criar.campos.dataInicial}
          />
        )}
        {repeticao === 'semanal' && (
          <Selecao
            rotulo="Dia da semana"
            value={diaSemana}
            onChange={(e) => setDiaSemana(Number(e.target.value))}
            erro={criar.campos.diaDaSemana}
          >
            {DIAS_DA_SEMANA.map((d, i) => (
              <option key={d} value={i}>
                {d}
              </option>
            ))}
          </Selecao>
        )}
        {repeticao === 'mensal' && (
          <Selecao
            rotulo="Dia do mês"
            value={diaMes}
            onChange={(e) => setDiaMes(Number(e.target.value))}
            erro={criar.campos.diaDoMes}
          >
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Selecao>
        )}
        <Selecao
          rotulo="Janela para as máquinas ligarem"
          value={janela}
          onChange={(e) => setJanela(Number(e.target.value))}
          erro={criar.campos.janelaHoras}
        >
          {Array.from({ length: JANELA_MAXIMA_HORAS }, (_, i) => i + 1).map((h) => (
            <option key={h} value={h}>
              {h} {h === 1 ? 'hora' : 'horas'}
              {h === JANELA_PADRAO_HORAS ? ' (padrão)' : ''}
            </option>
          ))}
        </Selecao>
        <p className="-mt-2 text-xs text-muted-foreground">
          Máquina desligada na hora marcada é tentada de novo até a janela acabar; depois fica
          marcada como pulada. Cada máquina roda uma vez por rodada.
        </p>

        <fieldset className="flex flex-col gap-2">
          <legend className="font-medium">Em quais máquinas</legend>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="alvo-do-agendamento"
              checked={alvo === 'todas'}
              onChange={() => setAlvo('todas')}
            />
            Todas as máquinas do cliente (as novas entram sozinhas)
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="alvo-do-agendamento"
              checked={alvo === 'selecionadas'}
              onChange={() => setAlvo('selecionadas')}
            />
            Só as máquinas que eu escolher
          </label>
          {alvo === 'selecionadas' && (
            <div className="rounded-control border border-border p-2">
              {maquinas.isPending ? (
                <Carregando />
              ) : maquinas.isError ? (
                <ErroAoCarregar
                  mensagem={mensagemDeErro(maquinas.error)}
                  tentarDeNovo={() => void maquinas.refetch()}
                />
              ) : elegiveis.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhuma máquina deste cliente tem o agente comum instalado.
                </p>
              ) : (
                <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                  {elegiveis.map((m) => (
                    <li key={m.id}>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={escolhidas.includes(m.id)}
                          onChange={(e) =>
                            setEscolhidas((l) =>
                              e.target.checked ? [...l, m.id] : l.filter((x) => x !== m.id),
                            )
                          }
                        />
                        <span className="min-w-0 break-words">
                          {m.nome}
                          <span className="ml-2 text-xs text-muted-foreground">{m.unidade}</span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              {criar.campos.maquinaIds && (
                <p className="mt-1 text-xs text-destructive">{criar.campos.maquinaIds}</p>
              )}
            </div>
          )}
        </fieldset>

        <Alerta tipo="aviso">
          Os pedidos saem no seu nome, como se você clicasse no botão: valem as mesmas travas (ações
          ligadas no cliente, uma ação por vez em cada máquina, até 5 máquinas novas por minuto).
        </Alerta>
        {criar.erroGeral && <Alerta tipo="erro">{mensagemDeErro(criar.erroGeral)}</Alerta>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variante="secundario" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button
            type="submit"
            carregando={criar.isPending}
            disabled={alvo === 'selecionadas' && escolhidas.length === 0}
          >
            Agendar
          </Button>
        </div>
      </form>
    </Dialogo>
  );
}

export function AgendamentosDoCliente({ cliente }: { cliente: ClienteDetalhe }) {
  const [novo, setNovo] = useState(false);
  const q = useQuery({
    queryKey: ['agendamentos', cliente.id],
    queryFn: () => api<AgendamentoDoCliente[]>(`/api/clientes/${cliente.id}/agendamentos`),
    refetchInterval: 60_000,
  });
  if (!cliente.ativo) return null;

  return (
    <section
      className="rounded-card border border-border p-4"
      aria-labelledby="agendamentos-titulo"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="agendamentos-titulo" className="flex items-center gap-2 font-semibold">
          <CalendarClock className="size-4" aria-hidden />
          Ações agendadas
        </h2>
        <Button tamanho="pequeno" onClick={() => setNovo(true)}>
          <Plus className="size-4" aria-hidden />
          Agendar ação
        </Button>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        Deixe a limpeza, o reparo ou a leitura marcados para a madrugada ou para todo mês. O sistema
        pede a ação nas máquinas que estiverem ligadas e mostra aqui o que rodou e o que ficou de
        fora. Reiniciar, renomear, desinstalar e trocar papel de parede não podem ser agendados.
      </p>
      {!cliente.acoesRemotasAtivas && (
        <Alerta tipo="aviso" className="mb-3">
          As ações remotas estão desligadas para este cliente: os agendamentos só rodam depois que
          alguém ligar (veja "Ações remotas" acima).
        </Alerta>
      )}
      {q.isPending ? (
        <Carregando />
      ) : q.isError ? (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <Vazio titulo="Nenhuma ação agendada">Use "Agendar ação" para marcar a primeira.</Vazio>
      ) : (
        <ul className="flex flex-col gap-3">
          {q.data.map((a) => (
            <CartaoDoAgendamento key={a.id} a={a} clienteId={cliente.id} />
          ))}
        </ul>
      )}
      <NovoAgendamento cliente={cliente} aberto={novo} aoFechar={() => setNovo(false)} />
    </section>
  );
}
