import {
  MODOS_ACESSO,
  RESULTADOS_ENCERRAMENTO,
  ROTULO_MODO_ACESSO,
  ROTULO_RESULTADO_SESSAO,
  ROTULO_EVENTO_CHAMADO,
  ROTULO_STATUS,
  ROTULO_URGENCIA,
  URGENCIAS,
  chamadoAberto,
  emPausa,
  type StatusChamado,
  type TipoEventoChamado,
} from '@glpi/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, MonitorPlay } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  BadgeClienteRespondeu,
  BadgeStatus,
  Prazo,
  Urgencia,
  estaAtrasado,
  useAgora,
} from '@/components/chamados/marcadores';
import { EquipamentosDoChamado } from '@/components/chamados/equipamentos';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AreaTexto, Campo, Selecao } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import type { ChamadoDetalhe } from '@/lib/tipos';
import { formatarDataHora, valoresDoFormulario } from '@/lib/utils';

export function Chamado() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['chamado', id],
    queryFn: () => api<ChamadoDetalhe>(`/api/chamados/${id}`),
  });
  return (
    <>
      <Link to="/fila" className="mb-3 inline-flex items-center gap-1 no-underline hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        Fila
      </Link>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && <Detalhe c={q.data} />}
    </>
  );
}

/** Button that opens a dialog; the content receives `fechar`. */
function Acao({
  rotulo,
  titulo,
  variante = 'secundario',
  children,
}: {
  rotulo: ReactNode;
  titulo: string;
  variante?: 'primario' | 'secundario' | 'destrutivo';
  children: (fechar: () => void) => ReactNode;
}) {
  const [aberto, setAberto] = useState(false);
  const fechar = () => setAberto(false);
  return (
    <>
      {/* On a phone a finger needs 44 px: the actions of a ticket are what the technician uses in the field (stage 6). */}
      <Button
        variante={variante}
        tamanho="pequeno"
        className="min-h-11 sm:min-h-8"
        onClick={() => setAberto(true)}
      >
        {rotulo}
      </Button>
      <Dialogo aberto={aberto} aoFechar={fechar} titulo={titulo}>
        {children(fechar)}
      </Dialogo>
    </>
  );
}

function useAcao(c: ChamadoDetalhe, caminho: string, aoConcluir?: () => void) {
  return useEnvio(
    (corpo: unknown) => api(`/api/chamados/${c.id}${caminho}`, { metodo: 'POST', corpo }),
    [['chamado', c.id], ['chamados']],
    aoConcluir,
  );
}

/** "Create an article from this ticket": the solution summary becomes a draft internal article, and the person goes to it. */
function CriarArtigoDoChamado({ c }: { c: ChamadoDetalhe }) {
  const navegar = useNavigate();
  const criar = useMutation({
    mutationFn: () =>
      api<{ id: string }>(`/api/chamados/${c.id}/artigo`, { metodo: 'POST', corpo: {} }),
    onSuccess: (r) => navegar(`/artigos/${r.id}`),
  });
  return (
    <>
      <Button
        variante="secundario"
        tamanho="pequeno"
        carregando={criar.isPending}
        onClick={() => criar.mutate()}
      >
        Criar artigo
      </Button>
      {criar.error && (
        <p className="w-full text-xs text-destructive">{mensagemDeErro(criar.error)}</p>
      )}
    </>
  );
}

function Detalhe({ c }: { c: ChamadoDetalhe }) {
  const { data: eu } = useSessao();
  const agora = useAgora();
  const assumir = useAcao(c, '/assumir');
  const retomar = useAcao(c, '/status');
  if (!eu) return null;
  const aberto = chamadoAberto(c.status);
  const urgencia = c.urgenciaConfirmada ?? c.urgenciaDeclarada;
  const atende = tem(eu, 'atender_chamados');

  return (
    <div className="flex flex-col gap-4">
      {/* Sticky header: urgency, status and deadline always visible. */}
      <header className="sticky top-0 z-10 -mx-4 border-b border-border bg-background px-4 py-3">
        <p className="font-mono text-xs text-muted-foreground">{c.numeroExibido}</p>
        <h1 className="text-xl font-semibold break-words">{c.titulo}</h1>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <BadgeStatus status={c.status} atrasado={estaAtrasado(c, agora)} />
          {c.clienteRespondeu && <BadgeClienteRespondeu />}
          <Urgencia
            urgencia={urgencia}
            declarada={c.urgenciaConfirmada ? c.urgenciaDeclarada : null}
          />
          {!c.urgenciaConfirmada && aberto && (
            <span className="text-xs text-muted-foreground">urgência a confirmar</span>
          )}
          <Prazo c={c} agora={agora} />
        </div>
      </header>
      {c.clienteRespondeu && c.status === 'aguardando_cliente' && (
        <p className="-mt-2 text-sm break-words text-muted-foreground">
          O cliente respondeu e o chamado continua aguardando. O prazo só volta a correr quando
          alguém da equipe agir.
        </p>
      )}

      {(assumir.error ?? retomar.error) && (
        <Alerta tipo="erro">{mensagemDeErro(assumir.error ?? retomar.error)}</Alerta>
      )}

      {atende && (
        <div className="flex flex-wrap gap-2">
          {aberto && c.responsavel?.id !== eu.id && (
            <Button
              tamanho="pequeno"
              className="min-h-11 sm:min-h-8"
              carregando={assumir.isPending}
              onClick={() => assumir.mutate({})}
            >
              Assumir
            </Button>
          )}
          {aberto && tem(eu, 'atribuir_chamados') && (
            <Acao rotulo="Atribuir" titulo="Atribuir a um técnico">
              {(fechar) => <FormAtribuir c={c} aoConcluir={fechar} />}
            </Acao>
          )}
          {aberto && (
            <Acao rotulo="Urgência" titulo="Confirmar ou alterar a urgência">
              {(fechar) => <FormUrgencia c={c} aoConcluir={fechar} />}
            </Acao>
          )}
          {aberto && !emPausa(c.status) && (
            <Acao rotulo="Pausar" titulo="Pausar o chamado">
              {(fechar) => <FormPausa c={c} aoConcluir={fechar} />}
            </Acao>
          )}
          {emPausa(c.status) && (
            <Button
              variante="secundario"
              tamanho="pequeno"
              className="min-h-11 sm:min-h-8"
              carregando={retomar.isPending}
              onClick={() => retomar.mutate({ status: 'em_atendimento' })}
            >
              Retomar atendimento
            </Button>
          )}
          {aberto && (
            <Acao rotulo="Agendar visita" titulo="Agendar visita">
              {(fechar) => <FormVisita c={c} aoConcluir={fechar} />}
            </Acao>
          )}
          {aberto && c.maquina?.temAnydesk && tem(eu, 'conectar_remoto') && (
            <Acao
              variante="primario"
              rotulo={
                <>
                  <MonitorPlay className="size-4" aria-hidden />
                  Conectar
                </>
              }
              titulo={`Conectar em ${c.maquina.nome}`}
            >
              {(fechar) => <FormConectar c={c} aoConcluir={fechar} />}
            </Acao>
          )}
          {aberto && (
            <Acao rotulo="Resolver" titulo="Marcar como resolvido">
              {(fechar) => (
                <FormTexto
                  c={c}
                  caminho="/resolver"
                  campo="resumo"
                  rotulo="Resumo da solução"
                  botao="Marcar como resolvido"
                  aoConcluir={fechar}
                />
              )}
            </Acao>
          )}
          {c.status === 'resolvido' && (
            <Acao rotulo="Registrar confirmação" titulo="O cliente confirmou a solução?">
              {(fechar) => (
                <FormTexto
                  c={c}
                  caminho="/confirmar"
                  campo="observacao"
                  rotulo="Observação (opcional)"
                  botao="Fechar chamado"
                  opcional
                  aoConcluir={fechar}
                />
              )}
            </Acao>
          )}
          {(c.status === 'resolvido' || c.status === 'fechado') && c.resumoSolucao && (
            <CriarArtigoDoChamado c={c} />
          )}
          {(c.status === 'resolvido' || c.status === 'fechado') && (
            <Acao rotulo="O problema continua" titulo="Reabrir chamado">
              {(fechar) => <FormReabrir c={c} aoConcluir={fechar} />}
            </Acao>
          )}
        </div>
      )}

      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-card border border-border p-4 sm:grid-cols-3">
        <Dado rotulo="Cliente">
          <Link to={`/clientes/${c.cliente.id}`}>{c.cliente.nome}</Link>
        </Dado>
        <Dado rotulo="Unidade / setor">
          {[c.unidade?.nome, c.setor?.nome].filter(Boolean).join(' · ') || '—'}
        </Dado>
        <Dado rotulo="Máquina">
          {c.maquina ? <Link to={`/maquinas/${c.maquina.id}`}>{c.maquina.nome}</Link> : '—'}
        </Dado>
        <Dado rotulo="Responsável">{c.responsavel?.nome ?? 'Sem responsável'}</Dado>
        <Dado rotulo="Quem pediu">
          {c.solicitanteNome ?? '—'}
          {c.viaComputador && (
            <span className="mt-0.5 block text-xs text-muted-foreground">
              Nome informado pela pessoa no computador. Não foi comprovado.
            </span>
          )}
        </Dado>
        {c.contatoRetorno && <Dado rotulo="Contato para retorno">{c.contatoRetorno}</Dado>}
        <Dado rotulo="Aberto em">{formatarDataHora(c.abertoEm)}</Dado>
        <div className="sm:col-span-3">
          <dt className="text-xs text-muted-foreground">Descrição</dt>
          <dd className="whitespace-pre-line break-words">{c.descricao}</dd>
        </div>
        {c.resumoSolucao && (
          <div className="sm:col-span-3">
            <dt className="text-xs text-muted-foreground">Solução</dt>
            <dd className="whitespace-pre-line break-words">{c.resumoSolucao}</dd>
          </div>
        )}
        {c.status === 'resolvido' && c.prazoConfirmacao && (
          <div className="sm:col-span-3">
            <Alerta tipo="info">
              Aguardando a confirmação do cliente. Sem resposta, o chamado fecha automaticamente em{' '}
              {formatarDataHora(c.prazoConfirmacao)}.
            </Alerta>
          </div>
        )}
      </dl>

      <Comentarios c={c} podeComentar={atende} />
      <Sessoes c={c} meuId={eu.id} />
      <Visitas c={c} podeRegistrar={atende} />
      <EquipamentosDoChamado
        chamadoId={c.id}
        podeRegistrar={atende}
        chamadoFechado={c.status === 'fechado'}
      />
      <LinhaDoTempo c={c} />
    </div>
  );
}

function Dado({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="rounded-card border border-border p-4">
      <h2 className="mb-3 font-semibold">{titulo}</h2>
      {children}
    </section>
  );
}

// ---------- Forms ----------

function FormTexto({
  c,
  caminho,
  campo,
  rotulo,
  botao,
  opcional,
  aoConcluir,
}: {
  c: ChamadoDetalhe;
  caminho: string;
  campo: string;
  rotulo: string;
  botao: string;
  opcional?: boolean;
  aoConcluir: () => void;
}) {
  const envio = useAcao(c, caminho, aoConcluir);
  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        envio.mutate(valoresDoFormulario(e.currentTarget));
      }}
      className="flex flex-col gap-4"
    >
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <AreaTexto
        rotulo={rotulo}
        name={campo}
        required={!opcional}
        rows={4}
        erro={envio.campos[campo]}
      />
      <Button type="submit" carregando={envio.isPending} className="self-start">
        {botao}
      </Button>
    </form>
  );
}

function FormReabrir({ c, aoConcluir }: { c: ChamadoDetalhe; aoConcluir: () => void }) {
  const navegar = useNavigate();
  const envio = useEnvio(
    (corpo: unknown) =>
      api<{ id: string; novo: boolean }>(`/api/chamados/${c.id}/reabrir`, { corpo }).then((r) => {
        if (r.novo) void navegar(`/chamados/${r.id}`);
        return r;
      }),
    [['chamado', c.id], ['chamados']],
    aoConcluir,
  );
  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        envio.mutate(valoresDoFormulario(e.currentTarget));
      }}
      className="flex flex-col gap-4"
    >
      <p className="text-muted-foreground">
        Até 7 dias depois do fechamento, o chamado volta com o mesmo técnico. Depois disso, um
        chamado novo é aberto e ligado a este.
      </p>
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <AreaTexto
        rotulo="O que continua acontecendo?"
        name="motivo"
        required
        rows={3}
        erro={envio.campos.motivo}
      />
      <Button type="submit" carregando={envio.isPending} className="self-start">
        Reabrir
      </Button>
    </form>
  );
}

function FormUrgencia({ c, aoConcluir }: { c: ChamadoDetalhe; aoConcluir: () => void }) {
  const atual = c.urgenciaConfirmada ?? c.urgenciaDeclarada;
  const [escolhida, setEscolhida] = useState(atual);
  const envio = useAcao(c, '/urgencia', aoConcluir);
  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        envio.mutate(valoresDoFormulario(e.currentTarget));
      }}
      className="flex flex-col gap-4"
    >
      <p className="text-muted-foreground">
        O cliente informou: {ROTULO_URGENCIA[c.urgenciaDeclarada]}.
      </p>
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <Selecao
        rotulo="Urgência"
        name="urgencia"
        value={escolhida}
        onChange={(e) => setEscolhida(e.target.value as typeof atual)}
      >
        {URGENCIAS.map((u) => (
          <option key={u} value={u}>
            {ROTULO_URGENCIA[u]}
          </option>
        ))}
      </Selecao>
      {escolhida !== atual && (
        <AreaTexto
          rotulo="Motivo da mudança"
          name="motivo"
          required
          rows={2}
          erro={envio.campos.motivo}
        />
      )}
      <Button type="submit" carregando={envio.isPending} className="self-start">
        {escolhida === atual ? 'Confirmar urgência' : 'Alterar urgência'}
      </Button>
    </form>
  );
}

function FormPausa({ c, aoConcluir }: { c: ChamadoDetalhe; aoConcluir: () => void }) {
  const envio = useAcao(c, '/status', aoConcluir);
  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        envio.mutate(valoresDoFormulario(e.currentTarget));
      }}
      className="flex flex-col gap-4"
    >
      <p className="text-muted-foreground">O tempo em pausa não conta para o prazo de resolução.</p>
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <Selecao rotulo="Motivo" name="status" required defaultValue="">
        <option value="" disabled>
          Escolha
        </option>
        {(['aguardando_cliente', 'aguardando_peca'] as StatusChamado[]).map((s) => (
          <option key={s} value={s}>
            {ROTULO_STATUS[s]}
          </option>
        ))}
      </Selecao>
      <Button type="submit" carregando={envio.isPending} className="self-start">
        Pausar
      </Button>
    </form>
  );
}

function FormVisita({ c, aoConcluir }: { c: ChamadoDetalhe; aoConcluir: () => void }) {
  const envio = useAcao(c, '/visitas', aoConcluir);
  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const v = valoresDoFormulario(e.currentTarget);
        envio.mutate({
          agendadaPara: v.agendadaPara ? new Date(v.agendadaPara).toISOString() : '',
          observacoes: v.observacoes,
        });
      }}
      className="flex flex-col gap-4"
    >
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <Campo
        rotulo="Data e hora"
        name="agendadaPara"
        type="datetime-local"
        required
        erro={envio.campos.agendadaPara}
      />
      <AreaTexto rotulo="Observações" name="observacoes" rows={2} />
      <Button type="submit" carregando={envio.isPending} className="self-start">
        Agendar
      </Button>
    </form>
  );
}

function FormAtribuir({ c, aoConcluir }: { c: ChamadoDetalhe; aoConcluir: () => void }) {
  const tecnicos = useQuery({
    queryKey: ['tecnicos'],
    queryFn: () => api<{ id: string; nome: string }[]>('/api/tecnicos'),
  });
  const envio = useAcao(c, '/atribuir', aoConcluir);
  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        envio.mutate(valoresDoFormulario(e.currentTarget));
      }}
      className="flex flex-col gap-4"
    >
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <Selecao
        rotulo="Técnico"
        name="responsavelId"
        required
        defaultValue={c.responsavel?.id ?? ''}
      >
        <option value="" disabled>
          {tecnicos.isPending ? 'Carregando…' : 'Escolha'}
        </option>
        {tecnicos.data?.map((t) => (
          <option key={t.id} value={t.id}>
            {t.nome}
          </option>
        ))}
      </Selecao>
      <Button type="submit" carregando={envio.isPending} className="self-start">
        Atribuir
      </Button>
    </form>
  );
}

/** Registers the attempt, then opens AnyDesk. Without a ticket there is no connection. */
function FormConectar({ c, aoConcluir }: { c: ChamadoDetalhe; aoConcluir: () => void }) {
  const [link, setLink] = useState<string | null>(null);
  const envio = useEnvio(
    (corpo: unknown) =>
      api<{ sessaoId: string; link: string }>(`/api/chamados/${c.id}/sessoes`, { corpo }).then(
        (r) => {
          setLink(r.link);
          window.location.href = r.link;
          return r;
        },
      ),
    [['chamado', c.id]],
  );
  if (link) {
    return (
      <div className="flex flex-col gap-4">
        <Alerta tipo="sucesso">Conexão registrada. O AnyDesk deve abrir agora.</Alerta>
        <a href={link} className="inline-flex items-center gap-2 self-start">
          <ExternalLink className="size-4" aria-hidden />
          Abrir o AnyDesk de novo
        </a>
        <p className="text-muted-foreground">
          Ao terminar, informe o resultado na seção "Sessões remotas".
        </p>
        <Button variante="secundario" onClick={aoConcluir} className="self-start">
          Concluir
        </Button>
      </div>
    );
  }
  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        envio.mutate(valoresDoFormulario(e.currentTarget));
      }}
      className="flex flex-col gap-4"
    >
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">Modo de acesso</legend>
        {MODOS_ACESSO.map((m) => (
          <label key={m} className="flex min-h-9 items-center gap-2">
            <input
              type="radio"
              name="modo"
              value={m}
              defaultChecked={m === c.maquina?.modoAcessoPadrao}
              required
            />
            {ROTULO_MODO_ACESSO[m]}
            {m === c.maquina?.modoAcessoPadrao && (
              <span className="text-xs text-muted-foreground">(padrão)</span>
            )}
          </label>
        ))}
      </fieldset>
      <Campo
        rotulo="Quem aceitou a conexão (se houver)"
        name="pessoaAceitouNome"
        autoComplete="off"
      />
      <p className="text-xs text-muted-foreground">
        A tentativa fica registrada no chamado. Nenhuma senha é guardada.
      </p>
      <Button type="submit" carregando={envio.isPending} className="self-start">
        Registrar e abrir o AnyDesk
      </Button>
    </form>
  );
}

// ---------- Sections ----------

function Comentarios({ c, podeComentar }: { c: ChamadoDetalhe; podeComentar: boolean }) {
  const [chave, setChave] = useState(0);
  const envio = useAcao(c, '/comentarios', () => setChave((k) => k + 1));
  return (
    <Secao titulo="Comentários">
      {c.comentarios.length === 0 && (
        <p className="mb-3 text-muted-foreground">Nenhum comentário ainda.</p>
      )}
      <ul className="mb-4 flex flex-col gap-3">
        {c.comentarios.map((x) => (
          <li
            key={x.id}
            className={
              x.interno ? 'rounded-card bg-surface p-3' : 'rounded-card border border-border p-3'
            }
          >
            <p className="text-xs text-muted-foreground">
              {x.autor} · {formatarDataHora(x.criadoEm)}
              {x.interno ? ' · interno' : ' · visível ao cliente'}
            </p>
            <p className="whitespace-pre-line break-words">{x.texto}</p>
          </li>
        ))}
      </ul>
      {podeComentar && (
        <form
          key={chave}
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget);
            envio.mutate({
              texto: String(d.get('texto') ?? ''),
              interno: d.get('visivel') !== 'on',
            });
          }}
          className="flex flex-col gap-3"
        >
          {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
          <AreaTexto
            rotulo="Novo comentário"
            name="texto"
            required
            rows={3}
            erro={envio.campos.texto}
          />
          <label className="flex min-h-9 items-center gap-2">
            <input type="checkbox" name="visivel" />
            Visível para o cliente (sem marcar, fica só para a equipe)
          </label>
          <Button type="submit" carregando={envio.isPending} className="self-start">
            Comentar
          </Button>
        </form>
      )}
    </Secao>
  );
}

function Sessoes({ c, meuId }: { c: ChamadoDetalhe; meuId: string }) {
  if (c.sessoes.length === 0 && !c.maquina) return null;
  return (
    <Secao titulo="Sessões remotas">
      {c.sessoes.length === 0 ? (
        <p className="text-muted-foreground">Nenhuma conexão neste chamado.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {c.sessoes.map((s) => (
            <li
              key={s.id}
              className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="min-w-0">
                <span className="block font-medium">
                  {s.tecnico} · {ROTULO_RESULTADO_SESSAO[s.resultado]}
                </span>
                <span className="block text-xs text-muted-foreground tabular">
                  {ROTULO_MODO_ACESSO[s.modo]} · início {formatarDataHora(s.iniciadaEm)}
                  {s.encerradaEm &&
                    ` · fim informado pelo técnico ${formatarDataHora(s.encerradaEm)}`}
                  {s.pessoaAceitouNome && ` · aceita por ${s.pessoaAceitouNome}`}
                </span>
              </span>
              {s.resultado === 'tentativa' && s.tecnicoId === meuId && (
                <Acao rotulo="Encerrar" titulo="Como terminou a conexão?">
                  {(fechar) => (
                    <FormEncerrar chamadoId={c.id} sessaoId={s.id} aoConcluir={fechar} />
                  )}
                </Acao>
              )}
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}

function FormEncerrar({
  chamadoId,
  sessaoId,
  aoConcluir,
}: {
  chamadoId: string;
  sessaoId: string;
  aoConcluir: () => void;
}) {
  const envio = useEnvio(
    (corpo: unknown) => api(`/api/sessoes/${sessaoId}/encerrar`, { corpo }),
    [['chamado', chamadoId]],
    aoConcluir,
  );
  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        envio.mutate(valoresDoFormulario(e.currentTarget));
      }}
      className="flex flex-col gap-4"
    >
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Resultado</legend>
        {RESULTADOS_ENCERRAMENTO.map((r) => (
          <label key={r} className="flex min-h-9 items-center gap-2">
            <input type="radio" name="resultado" value={r} required />
            {ROTULO_RESULTADO_SESSAO[r]}
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-muted-foreground">
        Depois de encerrada, a sessão não pode ser alterada.
      </p>
      <Button type="submit" carregando={envio.isPending} className="self-start">
        Encerrar sessão
      </Button>
    </form>
  );
}

function Visitas({ c, podeRegistrar }: { c: ChamadoDetalhe; podeRegistrar: boolean }) {
  const envio = useEnvio(
    ({ id, marco }: { id: string; marco: string }) =>
      api(`/api/visitas/${id}/marco`, { corpo: { marco } }),
    [['chamado', c.id], ['chamados']],
  );
  if (c.visitas.length === 0) return null;
  return (
    <Secao titulo="Visitas">
      {envio.error && (
        <Alerta tipo="erro" className="mb-3">
          {mensagemDeErro(envio.error)}
        </Alerta>
      )}
      <ul className="flex flex-col divide-y divide-border">
        {c.visitas.map((v) => {
          const proximo = !v.saidaEm
            ? 'saida'
            : !v.chegadaEm
              ? 'chegada'
              : !v.retornoEm
                ? 'retorno'
                : null;
          const rotulo = {
            saida: 'Registrar saída',
            chegada: 'Registrar chegada',
            retorno: 'Registrar retorno',
          };
          return (
            <li
              key={v.id}
              className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="min-w-0 text-sm">
                <span className="block font-medium">
                  {v.tecnico} · agendada para {formatarDataHora(v.agendadaPara)}
                </span>
                <span className="block text-xs text-muted-foreground tabular">
                  Saída {formatarDataHora(v.saidaEm)} · Chegada {formatarDataHora(v.chegadaEm)} ·
                  Retorno {formatarDataHora(v.retornoEm)}
                </span>
                {v.observacoes && <span className="block break-words">{v.observacoes}</span>}
              </span>
              {podeRegistrar && proximo && (
                <Button
                  variante="secundario"
                  tamanho="pequeno"
                  carregando={envio.isPending}
                  onClick={() => envio.mutate({ id: v.id, marco: proximo })}
                >
                  {rotulo[proximo]}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </Secao>
  );
}

function detalheEvento(tipo: TipoEventoChamado, d: Record<string, unknown> | null): string | null {
  if (!d) return null;
  if (tipo === 'status_alterado') {
    return `${ROTULO_STATUS[d.de as StatusChamado]} → ${ROTULO_STATUS[d.para as StatusChamado]}`;
  }
  if (tipo === 'urgencia_alterada') {
    return `${ROTULO_URGENCIA[d.de as keyof typeof ROTULO_URGENCIA]} → ${ROTULO_URGENCIA[d.para as keyof typeof ROTULO_URGENCIA]}: ${String(d.motivo ?? '')}`;
  }
  if (tipo === 'reaberto' || tipo === 'reaberto_como_novo') return String(d.motivo ?? '');
  if (tipo === 'sessao_encerrada')
    return ROTULO_RESULTADO_SESSAO[d.resultado as keyof typeof ROTULO_RESULTADO_SESSAO];
  return null;
}

function LinhaDoTempo({ c }: { c: ChamadoDetalhe }) {
  if (c.eventos.length === 0) return <Vazio titulo="Sem histórico" />;
  return (
    <Secao titulo="Linha do tempo">
      <ol className="flex flex-col gap-2">
        {[...c.eventos].reverse().map((e) => (
          <li key={e.id} className="text-sm">
            <span className="font-medium">{ROTULO_EVENTO_CHAMADO[e.tipo]}</span>
            {detalheEvento(e.tipo, e.dados) && (
              <span className="break-words"> · {detalheEvento(e.tipo, e.dados)}</span>
            )}
            <span className="block text-xs text-muted-foreground tabular">
              {formatarDataHora(e.criadoEm)} · {e.autor ?? 'Sistema'}
            </span>
          </li>
        ))}
      </ol>
    </Secao>
  );
}
