import { formatarDataHoraCliente, type ChamadoPortalDetalhe } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useBaseDosChamados } from '@/lib/pc';
import {
  BlocoConfirmar,
  BlocoEncerrado,
  DialogoReabrir,
  FormularioMensagem,
} from '@/components/portal/acoes-chamado';
import { StatusPortal } from '@/components/portal/chamado-portal';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { formatarTamanho, TEXTO_SITUACAO_ANEXO } from '@/lib/anexos-portal';
import { cn } from '@/lib/utils';

// What the customer sees of an attachment: name, size and the situation in words. The API
// never sends the block reason to the customer.
interface AnexoPortal {
  id: string;
  nome: string;
  tamanho: number;
  situacao: keyof typeof TEXTO_SITUACAO_ANEXO;
}

interface ListaAnexosPortal {
  anexos: AnexoPortal[];
}

const classeVoltar =
  'inline-flex min-h-11 items-center gap-2 rounded-control px-2 font-medium no-underline hover:bg-surface sm:min-h-9';

const classeLigacao =
  'inline-flex min-h-11 items-center font-medium underline underline-offset-4 break-all';

function Voltar() {
  const base = useBaseDosChamados();
  return (
    <Link
      to={base === '/pc/chamados' ? base : '/meus-chamados/todos'}
      className={cn(classeVoltar, 'mb-4 -ml-2')}
    >
      <ArrowLeft className="size-4" aria-hidden />
      Voltar
    </Link>
  );
}

/** Attachments of the ticket. Hidden when there are none; only approved files can be downloaded. */
function SecaoAnexos({ chamadoId }: { chamadoId: string }) {
  const q = useQuery({
    queryKey: ['portal', 'anexos', chamadoId],
    queryFn: () => api<ListaAnexosPortal>(`/api/chamados/${chamadoId}/anexos`),
  });
  const [baixando, setBaixando] = useState<string | null>(null);
  const [erroBaixar, setErroBaixar] = useState<string | null>(null);

  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <section aria-labelledby="portal-anexos" className="mb-6">
        <h2 id="portal-anexos" className="mb-2 text-lg font-semibold">
          Anexos
        </h2>
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      </section>
    );
  }
  if (q.data.anexos.length === 0) return null;

  const baixar = async (anexo: AnexoPortal) => {
    setBaixando(anexo.id);
    setErroBaixar(null);
    try {
      const { url } = await api<{ url: string }>(`/api/anexos/${anexo.id}/link`, {
        metodo: 'POST',
      });
      window.location.assign(url);
    } catch (e) {
      setErroBaixar(mensagemDeErro(e));
      setBaixando(null);
    }
  };

  return (
    <section aria-labelledby="portal-anexos" className="mb-6">
      <h2 id="portal-anexos" className="mb-2 text-lg font-semibold">
        Anexos
      </h2>
      {erroBaixar && (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {erroBaixar}
        </p>
      )}
      <ul className="divide-y divide-border rounded-card border border-border">
        {q.data.anexos.map((a) => (
          <li
            key={a.id}
            className="flex min-w-0 flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
          >
            <div className="min-w-0">
              <p className="font-medium break-all">{a.nome}</p>
              <p className="text-sm text-muted-foreground">
                {formatarTamanho(a.tamanho)} · {TEXTO_SITUACAO_ANEXO[a.situacao]}
              </p>
            </div>
            {a.situacao === 'disponivel' && (
              <Button
                type="button"
                variante="secundario"
                className="w-full shrink-0 sm:w-auto"
                aria-label={`Baixar ${a.nome}`}
                carregando={baixando === a.id}
                disabled={baixando !== null}
                onClick={() => void baixar(a)}
              >
                Baixar
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Dado({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{rotulo}</dt>
      <dd className="font-medium break-words">{children}</dd>
    </div>
  );
}

/** Ticket detail. The component is keyed by the ticket id, so state never leaks between tickets. */
export function PortalChamado() {
  const { id = '' } = useParams();
  return <DetalheChamado key={id} chamadoId={id} />;
}

function DetalheChamado({ chamadoId }: { chamadoId: string }) {
  const base = useBaseDosChamados();
  const q = useQuery({
    queryKey: ['portal', 'chamado', chamadoId],
    queryFn: () => api<ChamadoPortalDetalhe>(`/api/portal/chamados/${chamadoId}`),
    enabled: chamadoId !== '',
  });
  const [confirmado, setConfirmado] = useState(false);
  const [dialogoAberto, setDialogoAberto] = useState(false);

  if (q.isPending) {
    return (
      <>
        <Voltar />
        <Carregando />
      </>
    );
  }
  if (q.isError) {
    return (
      <>
        <Voltar />
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      </>
    );
  }

  const c = q.data;
  const prazo = c.prazoConfirmacaoEm
    ? formatarDataHoraCliente(new Date(c.prazoConfirmacaoEm))
    : null;
  const reabrir = c.acoes.reabrir;

  return (
    <article className="min-w-0">
      <Voltar />
      <h1 className="mb-4 text-xl font-semibold break-words">
        <span className="block font-mono text-sm font-normal text-muted-foreground break-all">
          {c.numero}
        </span>
        {c.titulo}
      </h1>

      {(c.origem || c.continuacoes.length > 0) && (
        <ul className="mb-4 flex flex-col">
          {c.origem && (
            <li>
              <Link to={`${base}/${c.origem.id}`} className={classeLigacao}>
                Continuação do chamado {c.origem.numero}
              </Link>
            </li>
          )}
          {c.continuacoes.map((ligado) => (
            <li key={ligado.id}>
              <Link to={`${base}/${ligado.id}`} className={classeLigacao}>
                Continuado no chamado {ligado.numero}
              </Link>
            </li>
          ))}
        </ul>
      )}

      <div
        className={cn(
          'mb-6 rounded-card border p-4',
          c.precisaDeAcao ? 'border-foreground bg-surface' : 'border-border',
        )}
      >
        <p className="mb-1 text-sm text-muted-foreground">Situação</p>
        <StatusPortal texto={c.statusTexto} precisaDeAcao={c.precisaDeAcao} destaque />
        {c.precisaDeAcao && <p className="mt-2 text-sm font-medium">Precisamos da sua ação.</p>}
        {c.prazoConfirmacaoTexto && <p className="mt-2 text-sm">{c.prazoConfirmacaoTexto}</p>}
        {prazo && <p className="mt-2 text-sm">Confirme até {prazo}</p>}
      </div>

      {confirmado && (
        <Alerta tipo="sucesso" className="mb-6">
          Obrigado! O chamado foi encerrado.
        </Alerta>
      )}

      <dl className="mb-6 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <Dado rotulo="Urgência">{c.urgencia}</Dado>
        {c.unidade && <Dado rotulo="Unidade">{c.unidade}</Dado>}
        {c.maquina && <Dado rotulo="Máquina">{c.maquina}</Dado>}
        {c.tecnico && <Dado rotulo="Atendido por">{c.tecnico}</Dado>}
        <Dado rotulo="Aberto em">{formatarDataHoraCliente(new Date(c.abertoEm))}</Dado>
      </dl>

      <section aria-labelledby="portal-descricao" className="mb-6">
        <h2 id="portal-descricao" className="mb-2 text-lg font-semibold">
          Descrição
        </h2>
        <p className="break-words whitespace-pre-line">{c.descricao}</p>
      </section>

      {c.resumoSolucao !== null && (
        <section aria-labelledby="portal-solucao" className="mb-6">
          <h2 id="portal-solucao" className="mb-2 text-lg font-semibold">
            Solução
          </h2>
          <p className="break-words whitespace-pre-line">{c.resumoSolucao}</p>
        </section>
      )}

      {c.acoes.confirmar && (
        <BlocoConfirmar
          chamadoId={c.id}
          aoAbrirReabrir={() => setDialogoAberto(true)}
          aoConfirmado={() => setConfirmado(true)}
        />
      )}

      {c.encerrado && reabrir !== null && (
        <BlocoEncerrado aoAbrirReabrir={() => setDialogoAberto(true)} />
      )}

      {reabrir !== null && (
        <DialogoReabrir
          chamadoId={c.id}
          reabrir={reabrir}
          aberto={dialogoAberto}
          aoFechar={() => setDialogoAberto(false)}
        />
      )}

      <SecaoAnexos chamadoId={c.id} />

      <section aria-labelledby="portal-andamento" className="mb-6">
        <h2 id="portal-andamento" className="mb-2 text-lg font-semibold">
          Andamento
        </h2>
        {c.linhaDoTempo.length > 0 ? (
          <ul className="divide-y divide-border rounded-card border border-border">
            {c.linhaDoTempo.map((e, i) => (
              <li
                key={`${e.em}-${i}`}
                className="flex min-w-0 flex-col gap-0.5 px-4 py-2.5 sm:flex-row sm:justify-between sm:gap-4"
              >
                <span className="min-w-0 break-words">{e.texto}</span>
                <time dateTime={e.em} className="shrink-0 text-sm text-muted-foreground">
                  {formatarDataHoraCliente(new Date(e.em))}
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Ainda não há atualizações.</p>
        )}
      </section>

      <section aria-labelledby="portal-conversa" className="mb-6">
        <h2 id="portal-conversa" className="mb-2 text-lg font-semibold">
          Conversa
        </h2>
        {c.comentarios.length > 0 ? (
          <ul className="flex flex-col gap-3">
            {c.comentarios.map((m) => (
              <li key={m.id} className="min-w-0 rounded-card border border-border px-4 py-3">
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium break-words">{m.autor}</span>
                  {m.daEquipe && (
                    <span className="rounded-control bg-surface px-2 py-0.5 text-xs font-medium">
                      Equipe
                    </span>
                  )}
                  <time dateTime={m.criadoEm} className="text-muted-foreground">
                    {formatarDataHoraCliente(new Date(m.criadoEm))}
                  </time>
                </p>
                <p className="mt-1 break-words whitespace-pre-line">{m.texto}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Ainda não há mensagens.</p>
        )}

        {c.acoes.comentar ? (
          <FormularioMensagem chamadoId={c.id} />
        ) : (
          <p className="mt-4 rounded-card border border-border px-4 py-3 text-sm break-words">
            {reabrir !== null
              ? 'Este chamado está encerrado. Para falar sobre ele, use "O problema continua".'
              : 'Este chamado está encerrado.'}
          </p>
        )}
      </section>
    </article>
  );
}
