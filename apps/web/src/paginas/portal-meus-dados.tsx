import {
  formatarDataHoraCliente,
  type LgpdPortal,
  type SolicitacaoLgpdPortal,
  type TipoSolicitacaoLgpd,
} from '@glpi/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { StatusLgpd, pedidoAberto } from '@/components/lgpd/status-lgpd';
import { api, mensagemDeErro } from '@/lib/api';
import { formatarDataPortal } from '@/lib/utils';
import { Cabecalho } from './placeholders';

// "Meus dados" (step 13): the customer asks for a copy or the deletion of their own data. The
// team answers each request by hand (see lgpd-equipe.tsx); this page only shows what the person
// asked and what happened, and the download of a copy while it lasts.

const CHAVE_LGPD = ['portal', 'lgpd'] as const;
const MSG_JA_EM_ANDAMENTO = 'Você já tem um pedido igual em andamento.';

const classeBotaoPrimario =
  'inline-flex min-h-11 items-center justify-center rounded-control bg-accent px-4 font-medium text-accent-foreground no-underline hover:bg-accent-hover sm:min-h-9';

export function PortalMeusDados() {
  const q = useQuery({
    queryKey: CHAVE_LGPD,
    queryFn: () => api<LgpdPortal>('/api/portal/lgpd'),
  });

  return (
    <>
      <Cabecalho titulo="Meus dados" />
      <p className="mb-4 break-words">
        Aqui você pede uma cópia dos seus dados pessoais ou a exclusão deles. Cada pedido é
        analisado por uma pessoa da Cybertec.
      </p>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && (
        <>
          <p className="mb-6 break-words">
            A Cybertec responde em até {q.data.prazoDias} dias corridos.
            {q.data.prazoProvisorio &&
              ' Esse prazo é provisório, até a confirmação com advogado ou contador.'}
          </p>
          <Pedir lgpd={q.data} />
          <Pedidos solicitacoes={q.data.solicitacoes} />
        </>
      )}
    </>
  );
}

function Pedir({ lgpd }: { lgpd: LgpdPortal }) {
  const qc = useQueryClient();
  const [exclusaoAberta, setExclusaoAberta] = useState(false);
  const pedir = useMutation({
    mutationFn: (tipo: TipoSolicitacaoLgpd) =>
      api<SolicitacaoLgpdPortal>('/api/portal/lgpd', { corpo: { tipo } }),
    onSuccess: async () => {
      setExclusaoAberta(false);
      await qc.invalidateQueries({ queryKey: CHAVE_LGPD });
    },
  });

  const emAndamento = (tipo: TipoSolicitacaoLgpd) =>
    lgpd.solicitacoes.some((s) => s.tipo === tipo && pedidoAberto(s.status));
  const copiaEmAndamento = emAndamento('copia');
  const exclusaoEmAndamento = emAndamento('exclusao');

  return (
    <section aria-label="Fazer um pedido" className="mb-8 grid gap-4 sm:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-3 rounded-card border border-border p-4">
        <h2 className="font-semibold">Cópia dos meus dados</h2>
        <p className="text-sm break-words text-muted-foreground">
          Você recebe um arquivo com os seus dados pessoais, os seus chamados, os seus comentários e
          o registro dos seus acessos. O arquivo fica disponível por {lgpd.validadeCopiaDias} dias.
        </p>
        <div className="mt-auto flex flex-col gap-2">
          <Button
            type="button"
            className="w-full"
            disabled={copiaEmAndamento || pedir.isPending}
            aria-describedby={copiaEmAndamento ? 'pedido-copia-andamento' : undefined}
            onClick={() => pedir.mutate('copia')}
          >
            Pedir uma cópia dos meus dados
          </Button>
          {copiaEmAndamento && (
            <p id="pedido-copia-andamento" className="text-sm break-words">
              {MSG_JA_EM_ANDAMENTO}
            </p>
          )}
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-3 rounded-card border border-border p-4">
        <h2 className="font-semibold">Exclusão dos meus dados</h2>
        <p className="text-sm break-words text-muted-foreground">
          Se o pedido for aprovado, a sua conta é desativada e você não consegue mais entrar.
        </p>
        <div className="mt-auto flex flex-col gap-2">
          <Button
            type="button"
            variante="secundario"
            className="w-full"
            disabled={exclusaoEmAndamento || pedir.isPending}
            aria-describedby={exclusaoEmAndamento ? 'pedido-exclusao-andamento' : undefined}
            onClick={() => setExclusaoAberta(true)}
          >
            Pedir a exclusão dos meus dados
          </Button>
          {exclusaoEmAndamento && (
            <p id="pedido-exclusao-andamento" className="text-sm break-words">
              {MSG_JA_EM_ANDAMENTO}
            </p>
          )}
        </div>
      </div>

      {pedir.error && !exclusaoAberta && (
        <Alerta tipo="erro" className="sm:col-span-2">
          {mensagemDeErro(pedir.error)}
        </Alerta>
      )}

      <Dialogo
        aberto={exclusaoAberta}
        aoFechar={() => setExclusaoAberta(false)}
        titulo="Pedir a exclusão dos meus dados?"
      >
        <p className="mb-4 break-words">
          A equipe vai analisar o pedido. Se for aprovado, sua conta será desativada na hora e você
          não conseguirá mais entrar. Os chamados são mantidos pela loja, sem o seu nome e sem o seu
          telefone. Em alguns casos o pedido pode ser recusado, com o motivo, quando a lei exige
          guardar os registros.
        </p>
        {pedir.error && exclusaoAberta && (
          <Alerta tipo="erro" className="mb-4">
            {mensagemDeErro(pedir.error)}
          </Alerta>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variante="secundario"
            className="w-full sm:w-auto"
            disabled={pedir.isPending}
            onClick={() => setExclusaoAberta(false)}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variante="destrutivo"
            className="w-full sm:w-auto"
            carregando={pedir.isPending}
            onClick={() => pedir.mutate('exclusao')}
          >
            Sim, pedir a exclusão
          </Button>
        </div>
      </Dialogo>
    </section>
  );
}

function Pedidos({ solicitacoes }: { solicitacoes: SolicitacaoLgpdPortal[] }) {
  return (
    <section aria-labelledby="meus-pedidos">
      <h2 id="meus-pedidos" className="mb-3 text-lg font-semibold">
        Seus pedidos
      </h2>
      {solicitacoes.length === 0 ? (
        <Vazio titulo="Você ainda não fez nenhum pedido." />
      ) : (
        <ul className="flex flex-col gap-3">
          {solicitacoes.map((s) => (
            <li
              key={s.id}
              className="flex min-w-0 flex-col gap-2 rounded-card border border-border px-4 py-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium break-words">{s.tipoTexto}</h3>
                <StatusLgpd status={s.status} texto={s.statusTexto} />
              </div>
              <p className="text-sm">Pedido em {formatarDataPortal(s.criadaEm)}</p>
              {pedidoAberto(s.status) && (
                <p className="text-sm">Prazo provisório: {formatarDataPortal(s.prazoEm)}</p>
              )}
              {s.encerradaEm && (
                <p className="text-sm">Encerrado em {formatarDataPortal(s.encerradaEm)}</p>
              )}
              {s.status === 'recusada' && s.motivoRecusa && (
                <p className="text-sm break-words">Motivo: {s.motivoRecusa}</p>
              )}
              {s.status === 'concluida' && s.tipo === 'exclusao' && (
                <p className="text-sm">Sua exclusão foi concluída.</p>
              )}
              {s.copia?.disponivel && (
                <div className="flex flex-col gap-2">
                  <a
                    href={`/api/portal/lgpd/${s.id}/copia`}
                    download
                    className={`${classeBotaoPrimario} w-full sm:w-auto`}
                  >
                    Baixar minha cópia
                  </a>
                  <p className="text-sm">
                    Disponível até {formatarDataHoraCliente(new Date(s.copia.expiraEm))}
                  </p>
                </div>
              )}
              {s.copia?.expirou && (
                <p className="text-sm break-words">
                  A cópia expirou e foi apagada. Peça uma nova se precisar.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
