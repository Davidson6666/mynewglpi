import type { EmpresaPortal, EmpresasPortal, WhatsappPortal } from '@glpi/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { formatarDataPortal } from '@/lib/utils';
import { Cabecalho } from './placeholders';

const classeBotaoSecundario =
  'inline-flex min-h-11 items-center justify-center rounded-control border border-border bg-background px-4 font-medium no-underline hover:bg-surface sm:min-h-9';

/** The customer's companies: addresses, units, sectors, people and the WhatsApp choice. */
export function PortalEmpresa() {
  const q = useQuery({
    queryKey: ['portal', 'empresa'],
    queryFn: () => api<EmpresasPortal>('/api/portal/empresa'),
  });

  return (
    <>
      <Cabecalho titulo="Minha empresa" />
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.empresas.length === 0 && (
        <Vazio titulo="Nenhuma empresa encontrada para a sua conta." />
      )}
      {q.data?.empresas.map((e, i) => (
        <Empresa key={`${e.nome}-${i}`} empresa={e} />
      ))}
      {q.data && <BlocoWhatsapp />}
    </>
  );
}

function Empresa({ empresa: e }: { empresa: EmpresaPortal }) {
  return (
    <section aria-label={e.nome} className="mb-10 flex flex-col gap-6">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold break-words">{e.nome}</h2>
        {e.nomeFantasia && (
          <p className="break-words text-muted-foreground">Nome fantasia: {e.nomeFantasia}</p>
        )}
        {e.endereco && <p className="break-words">Endereço: {e.endereco}</p>}
        {e.podeGerirEquipe && (
          <Link to="/minha-equipe" className={`${classeBotaoSecundario} mt-3 w-full sm:w-auto`}>
            Gerenciar equipe
          </Link>
        )}
      </div>

      <section aria-labelledby={`unidades-${e.nome}`}>
        <h3 id={`unidades-${e.nome}`} className="mb-3 font-semibold">
          Unidades
        </h3>
        <ul className="flex flex-col gap-3">
          {e.unidades.map((u) => (
            <li key={u.id} className="min-w-0 rounded-card border border-border px-4 py-3">
              <p className="font-medium break-words">{u.nome}</p>
              {u.endereco && <p className="text-sm break-words">Endereço: {u.endereco}</p>}
              {u.responsavelLocal && (
                <p className="text-sm break-words">Contato no local: {u.responsavelLocal}</p>
              )}
              <p className="text-sm break-words text-muted-foreground">
                {u.setores.length > 0
                  ? `Setores: ${u.setores.join(', ')}`
                  : 'Nenhum setor cadastrado'}
              </p>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-muted-foreground">
          Contatos da unidade: para mudar dados da unidade, fale com a Cybertec.
        </p>
      </section>

      <section aria-labelledby={`pessoas-${e.nome}`}>
        <h3 id={`pessoas-${e.nome}`} className="mb-3 font-semibold">
          Pessoas
        </h3>
        <ul className="divide-y divide-border rounded-card border border-border">
          {e.pessoas.map((p, i) => (
            <li key={`${p.nome}-${i}`} className="flex min-w-0 flex-col gap-0.5 px-4 py-3">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium break-words">{p.nome}</span>
                {p.voce && <span className="text-sm text-muted-foreground">(você)</span>}
                <span className="inline-flex rounded-control border border-border bg-surface px-2 py-0.5 text-xs font-medium">
                  {p.perfil}
                </span>
              </span>
              {p.email && (
                <span className="text-sm break-all text-muted-foreground">{p.email}</span>
              )}
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}

const TEXTO_WHATSAPP =
  'Se você aceitar, a Cybertec poderá avisar você por WhatsApp sobre os seus chamados. Hoje o sistema ainda não envia mensagens por WhatsApp; guardamos apenas a sua escolha.';

/** Plain text of the consent state; both dates stay visible after a withdrawal. */
export function textoAceiteWhatsapp(w: WhatsappPortal): string {
  if (!w.aceitoEm) return 'Você ainda não aceitou.';
  const aceito = `Aceito em ${formatarDataPortal(w.aceitoEm)}`;
  return w.retiradoEm ? `${aceito} · Retirado em ${formatarDataPortal(w.retiradoEm)}` : aceito;
}

/** WhatsApp consent: accept, or withdraw after a confirmation. Stored only; nothing is sent. */
function BlocoWhatsapp() {
  const qc = useQueryClient();
  const [confirmando, setConfirmando] = useState(false);
  const q = useQuery({
    queryKey: ['portal', 'whatsapp'],
    queryFn: () => api<WhatsappPortal>('/api/portal/whatsapp'),
  });
  const aceitar = useMutation({
    mutationFn: () => api<WhatsappPortal>('/api/portal/whatsapp/aceitar', { corpo: {} }),
    onSuccess: (dados) => qc.setQueryData(['portal', 'whatsapp'], dados),
  });
  const retirar = useMutation({
    mutationFn: () => api<WhatsappPortal>('/api/portal/whatsapp/retirar', { corpo: {} }),
    onSuccess: (dados) => {
      qc.setQueryData(['portal', 'whatsapp'], dados);
      setConfirmando(false);
    },
  });
  const ocupado = aceitar.isPending || retirar.isPending;
  const erro = aceitar.error ?? retirar.error;

  return (
    <section
      aria-labelledby="portal-whatsapp"
      className="mb-6 rounded-card border border-border bg-surface p-4"
    >
      <h2 id="portal-whatsapp" className="mb-2 text-lg font-semibold">
        Avisos por WhatsApp
      </h2>
      <p className="mb-4 text-sm break-words">{TEXTO_WHATSAPP}</p>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && (
        <>
          <p className="mb-4 font-medium break-words">{textoAceiteWhatsapp(q.data)}</p>
          {erro && (
            <Alerta tipo="erro" className="mb-4">
              {mensagemDeErro(erro)}
            </Alerta>
          )}
          {q.data.ativo ? (
            <Button
              type="button"
              variante="secundario"
              className="w-full sm:w-auto"
              disabled={ocupado}
              onClick={() => setConfirmando(true)}
            >
              Retirar o aceite
            </Button>
          ) : (
            <Button
              type="button"
              className="w-full sm:w-auto"
              carregando={aceitar.isPending}
              disabled={ocupado}
              onClick={() => aceitar.mutate(undefined)}
            >
              Aceitar avisos por WhatsApp
            </Button>
          )}
        </>
      )}
      <Dialogo
        aberto={confirmando}
        aoFechar={() => setConfirmando(false)}
        titulo="Retirar o aceite de WhatsApp?"
      >
        <p className="mb-4 break-words">
          Depois de retirar, a Cybertec não poderá avisar você por WhatsApp. Você pode aceitar de
          novo quando quiser.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variante="secundario"
            className="w-full sm:w-auto"
            disabled={retirar.isPending}
            onClick={() => setConfirmando(false)}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variante="destrutivo"
            className="w-full sm:w-auto"
            carregando={retirar.isPending}
            onClick={() => retirar.mutate(undefined)}
          >
            Sim, retirar o aceite
          </Button>
        </div>
      </Dialogo>
    </section>
  );
}
