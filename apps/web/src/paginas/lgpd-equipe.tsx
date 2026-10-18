import { formatarDataHoraCliente, type SolicitacaoLgpdEquipe } from '@glpi/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { StatusLgpd, pedidoAberto } from '@/components/lgpd/status-lgpd';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AreaTexto } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, ErroDaApi, mensagemDeErro } from '@/lib/api';
import { formatarDataPortal } from '@/lib/utils';
import { Cabecalho } from './placeholders';

// "Solicitações LGPD" (step 13): the team (store manager and admins) answers the copy and
// deletion requests by hand. Every action refetches the list, so the screen shows what the server
// kept. Nothing here is automatic: a deletion needs an explicit confirmation.

const CHAVE_LGPD_EQUIPE = ['lgpd-equipe'] as const;

/** What a dialog is about: the request and the action the team chose on it. */
type Acao =
  | { tipo: 'gerar'; solicitacao: SolicitacaoLgpdEquipe }
  | { tipo: 'recusar'; solicitacao: SolicitacaoLgpdEquipe }
  | { tipo: 'excluir'; solicitacao: SolicitacaoLgpdEquipe };

/** What the deletion does, in the words the team reads before confirming. */
const O_QUE_A_EXCLUSAO_FAZ = [
  'A conta será desativada agora e a pessoa será avisada por e-mail.',
  'Nome, e-mail e senha da conta serão anonimizados.',
  'Os chamados ficam, sem o nome e sem o telefone da pessoa.',
  'Comentários, eventos e a auditoria ficam, sem alteração, por obrigação de guardar registros.',
  'Preferências, convites e tentativas de login dessa pessoa são apagados.',
  'Os prazos de retenção ainda dependem de confirmação jurídica.',
];

export function LgpdEquipe() {
  const qc = useQueryClient();
  const [acao, setAcao] = useState<Acao | null>(null);
  const q = useQuery({
    queryKey: CHAVE_LGPD_EQUIPE,
    queryFn: () => api<SolicitacaoLgpdEquipe[]>('/api/lgpd'),
  });

  const atualizar = () => qc.invalidateQueries({ queryKey: CHAVE_LGPD_EQUIPE });

  const analisar = useMutation({
    mutationFn: (id: string) => api<null>(`/api/lgpd/${id}/analisar`, { corpo: {} }),
    onSuccess: atualizar,
  });
  const gerar = useMutation({
    mutationFn: (id: string) =>
      api<{ expiraEm: string }>(`/api/lgpd/${id}/gerar-copia`, { corpo: {} }),
    onSuccess: async () => {
      setAcao(null);
      await atualizar();
    },
  });
  const recusar = useMutation({
    mutationFn: (args: { id: string; motivo: string }) =>
      api<null>(`/api/lgpd/${args.id}/recusar`, { corpo: { motivo: args.motivo } }),
    onSuccess: async () => {
      setAcao(null);
      await atualizar();
    },
  });
  const excluir = useMutation({
    mutationFn: (id: string) =>
      api<null>(`/api/lgpd/${id}/executar-exclusao`, { corpo: { confirmar: true } }),
    onSuccess: async () => {
      setAcao(null);
      await atualizar();
    },
  });

  const ocupado = analisar.isPending || gerar.isPending || recusar.isPending || excluir.isPending;
  // The errors of the dialogs (generate, refuse, delete) are shown inside their dialog.
  const erroAcao = analisar.error;

  return (
    <>
      <Cabecalho titulo="Solicitações LGPD" />
      <p className="mb-6 break-words text-muted-foreground">
        Pedidos de cópia e de exclusão de dados feitos pelas pessoas dos clientes. Os prazos são
        provisórios, até a confirmação com advogado ou contador.
      </p>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {erroAcao && (
        <Alerta tipo="erro" className="mb-4">
          {mensagemDeErro(erroAcao)}
        </Alerta>
      )}
      {q.data?.length === 0 && <Vazio titulo="Nenhuma solicitação até agora." />}
      {q.data && q.data.length > 0 && (
        <ul className="flex flex-col gap-4">
          {q.data.map((s) => (
            <CartaoSolicitacao
              key={s.id}
              solicitacao={s}
              ocupado={ocupado}
              analisando={analisar.isPending && analisar.variables === s.id}
              aoAnalisar={() => analisar.mutate(s.id)}
              aoAbrirAcao={(tipo) => {
                recusar.reset();
                excluir.reset();
                gerar.reset();
                setAcao({ tipo, solicitacao: s });
              }}
            />
          ))}
        </ul>
      )}

      <DialogoGerar
        acao={acao?.tipo === 'gerar' ? acao : null}
        aoFechar={() => setAcao(null)}
        carregando={gerar.isPending}
        erro={gerar.error ? mensagemDeErro(gerar.error) : null}
        aoConfirmar={(id) => gerar.mutate(id)}
      />
      {/* Keyed by the open request: each opening starts with empty fields (the key changes). */}
      <DialogoRecusar
        key={acao?.tipo === 'recusar' ? acao.solicitacao.id : 'recusar-fechado'}
        acao={acao?.tipo === 'recusar' ? acao : null}
        aoFechar={() => setAcao(null)}
        carregando={recusar.isPending}
        erroApi={recusar.error instanceof ErroDaApi ? recusar.error : null}
        aoConfirmar={(id, motivo) => recusar.mutate({ id, motivo })}
      />
      <DialogoExcluir
        key={acao?.tipo === 'excluir' ? acao.solicitacao.id : 'excluir-fechado'}
        acao={acao?.tipo === 'excluir' ? acao : null}
        aoFechar={() => setAcao(null)}
        carregando={excluir.isPending}
        erro={excluir.error ? mensagemDeErro(excluir.error) : null}
        aoConfirmar={(id) => excluir.mutate(id)}
      />
    </>
  );
}

function CartaoSolicitacao({
  solicitacao: s,
  ocupado,
  analisando,
  aoAnalisar,
  aoAbrirAcao,
}: {
  solicitacao: SolicitacaoLgpdEquipe;
  ocupado: boolean;
  analisando: boolean;
  aoAnalisar: () => void;
  aoAbrirAcao: (tipo: Acao['tipo']) => void;
}) {
  const aberto = pedidoAberto(s.status);
  const copia = s.tipo === 'copia';
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-card border border-border px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold break-words">{s.tipoTexto}</h2>
        <StatusLgpd status={s.status} texto={s.statusTexto} />
        {s.atrasada && (
          <span className="inline-flex rounded-control bg-[var(--status-atrasado-bg)] px-2 py-0.5 text-xs font-medium whitespace-nowrap text-[var(--status-atrasado-fg)]">
            Atrasado
          </span>
        )}
      </div>
      <p className="break-words">
        <span className="text-muted-foreground">Cliente: </span>
        {s.cliente.nome}
      </p>
      <p className="break-words">
        <span className="text-muted-foreground">Pessoa: </span>
        {s.pessoa.nome}
      </p>
      <p className="break-all">
        <span className="text-muted-foreground">E-mail: </span>
        {s.pessoa.email}
      </p>
      <p className="text-sm">Pedido em {formatarDataPortal(s.criadaEm)}</p>
      {aberto && <p className="text-sm">Prazo provisório: {formatarDataPortal(s.prazoEm)}</p>}
      {s.encerradaEm && <p className="text-sm">Encerrado em {formatarDataPortal(s.encerradaEm)}</p>}
      {s.status === 'recusada' && s.motivoRecusa && (
        <p className="text-sm break-words">Motivo da recusa: {s.motivoRecusa}</p>
      )}
      {s.copia?.disponivel && (
        <p className="text-sm">
          Cópia disponível para a pessoa até {formatarDataHoraCliente(new Date(s.copia.expiraEm))}
        </p>
      )}
      {s.observacoesInternas && (
        <div className="rounded-control bg-surface p-3">
          <p className="text-xs font-medium text-muted-foreground">Observações internas</p>
          <p className="text-sm break-words whitespace-pre-line">{s.observacoesInternas}</p>
        </div>
      )}

      {s.status === 'aberta' && (
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            className="w-full sm:w-auto"
            carregando={analisando}
            disabled={ocupado}
            onClick={aoAnalisar}
          >
            Começar análise
          </Button>
          <Button
            type="button"
            variante="secundario"
            className="w-full sm:w-auto"
            disabled={ocupado}
            onClick={() => aoAbrirAcao('recusar')}
          >
            Recusar…
          </Button>
        </div>
      )}
      {s.status === 'em_andamento' && (
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          {copia ? (
            <Button
              type="button"
              className="w-full sm:w-auto"
              disabled={ocupado}
              onClick={() => aoAbrirAcao('gerar')}
            >
              Gerar cópia dos dados
            </Button>
          ) : (
            <Button
              type="button"
              variante="destrutivo"
              className="w-full sm:w-auto"
              disabled={ocupado}
              onClick={() => aoAbrirAcao('excluir')}
            >
              Executar exclusão…
            </Button>
          )}
          <Button
            type="button"
            variante="secundario"
            className="w-full sm:w-auto"
            disabled={ocupado}
            onClick={() => aoAbrirAcao('recusar')}
          >
            Recusar…
          </Button>
        </div>
      )}
    </li>
  );
}

function DialogoGerar({
  acao,
  aoFechar,
  carregando,
  erro,
  aoConfirmar,
}: {
  acao: Extract<Acao, { tipo: 'gerar' }> | null;
  aoFechar: () => void;
  carregando: boolean;
  erro: string | null;
  aoConfirmar: (id: string) => void;
}) {
  return (
    <Dialogo aberto={acao !== null} aoFechar={aoFechar} titulo="Gerar a cópia dos dados?">
      <p className="mb-4 break-words">
        A cópia terá só os dados pessoais desta pessoa e ficará disponível para ela por 7 dias.
      </p>
      {erro && (
        <Alerta tipo="erro" className="mb-4">
          {erro}
        </Alerta>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variante="secundario"
          className="w-full sm:w-auto"
          disabled={carregando}
          onClick={aoFechar}
        >
          Cancelar
        </Button>
        <Button
          type="button"
          className="w-full sm:w-auto"
          carregando={carregando}
          onClick={() => acao && aoConfirmar(acao.solicitacao.id)}
        >
          Sim, gerar a cópia
        </Button>
      </div>
    </Dialogo>
  );
}

function DialogoRecusar({
  acao,
  aoFechar,
  carregando,
  erroApi,
  aoConfirmar,
}: {
  acao: Extract<Acao, { tipo: 'recusar' }> | null;
  aoFechar: () => void;
  carregando: boolean;
  erroApi: ErroDaApi | null;
  aoConfirmar: (id: string, motivo: string) => void;
}) {
  const [motivo, setMotivo] = useState('');
  const erroMotivo = erroApi?.campos.motivo;

  const enviar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (acao && !carregando) aoConfirmar(acao.solicitacao.id, motivo);
  };

  return (
    <Dialogo aberto={acao !== null} aoFechar={aoFechar} titulo="Recusar o pedido?">
      <form noValidate onSubmit={enviar} className="flex flex-col gap-4">
        {erroApi && !erroMotivo && <Alerta tipo="erro">{erroApi.mensagem}</Alerta>}
        <AreaTexto
          id="lgpd-motivo"
          rotulo="Motivo da recusa (a pessoa vai ler)"
          ajuda="Só recuse quando a lei exigir guardar os registros. Explique com clareza."
          rows={4}
          maxLength={500}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          erro={erroMotivo}
        />
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variante="secundario"
            className="w-full sm:w-auto"
            disabled={carregando}
            onClick={aoFechar}
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            variante="destrutivo"
            className="w-full sm:w-auto"
            carregando={carregando}
          >
            Recusar pedido
          </Button>
        </div>
      </form>
    </Dialogo>
  );
}

function DialogoExcluir({
  acao,
  aoFechar,
  carregando,
  erro,
  aoConfirmar,
}: {
  acao: Extract<Acao, { tipo: 'excluir' }> | null;
  aoFechar: () => void;
  carregando: boolean;
  erro: string | null;
  aoConfirmar: (id: string) => void;
}) {
  const [revisado, setRevisado] = useState(false);
  return (
    <Dialogo aberto={acao !== null} aoFechar={aoFechar} titulo="Executar a exclusão?">
      <p className="mb-3 font-medium break-words">O que acontece:</p>
      <ul className="mb-4 list-disc space-y-1 pl-5 text-sm break-words">
        {O_QUE_A_EXCLUSAO_FAZ.map((linha) => (
          <li key={linha}>{linha}</li>
        ))}
      </ul>
      <label className="mb-4 flex min-h-11 cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          className="size-5 shrink-0 accent-accent"
          checked={revisado}
          onChange={(e) => setRevisado(e.target.checked)}
        />
        <span className="break-words">Revisei este pedido e confirmo a exclusão</span>
      </label>
      {erro && (
        <Alerta tipo="erro" className="mb-4">
          {erro}
        </Alerta>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variante="secundario"
          className="w-full sm:w-auto"
          disabled={carregando}
          onClick={aoFechar}
        >
          Cancelar
        </Button>
        <Button
          type="button"
          variante="destrutivo"
          className="w-full sm:w-auto"
          carregando={carregando}
          disabled={!revisado}
          onClick={() => acao && aoConfirmar(acao.solicitacao.id)}
        >
          Executar exclusão
        </Button>
      </div>
    </Dialogo>
  );
}
