import type {
  EmpresaPortal,
  EmpresasPortal,
  PreferenciasAvisoPortal,
  WhatsappPortal,
} from '@glpi/shared';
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
      <BlocoAvisosEmail gestor={q.data?.empresas.some((e) => e.podeGerirEquipe) ?? false} />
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

const TEXTO_AVISOS_SEMPRE =
  'O sino do portal sempre mostra os avisos. Os e-mails de convite, de recuperação de senha e de acesso à conta são sempre enviados, porque são necessários para a sua segurança.';
const TEXTO_CONTEUDO_EMAIL =
  'O e-mail traz só o número do chamado e um link para entrar no portal.';
const CHAVE_PREFERENCIAS_AVISO = ['portal', 'preferencias-aviso'] as const;

/**
 * Which notice e-mails the customer wants (step 11). Each change is saved at once, with both
 * values, and reverted if the save fails. The bell and the access e-mails are not here.
 */
/** Only the customer manager sees the team switch (it has no effect for anyone else). */
const TEXTO_AVISOS_EQUIPE =
  'Receba também os avisos dos chamados dos seus colegas, nas unidades que você gerencia.';

function BlocoAvisosEmail({ gestor }: { gestor: boolean }) {
  const qc = useQueryClient();
  const [aviso, setAviso] = useState('');
  // The values on screen: changed at once (local state, so the box shows the new state in the
  // same event), and put back if the save fails.
  const [valores, setValores] = useState<PreferenciasAvisoPortal | null>(null);
  const q = useQuery({
    queryKey: CHAVE_PREFERENCIAS_AVISO,
    queryFn: () => api<PreferenciasAvisoPortal>('/api/portal/preferencias-aviso'),
  });
  const atuais = valores ?? q.data;
  const salvar = useMutation({
    mutationFn: (novas: PreferenciasAvisoPortal) =>
      api<PreferenciasAvisoPortal>('/api/portal/preferencias-aviso', {
        metodo: 'PUT',
        corpo: novas,
      }),
    onSuccess: (dados) => {
      setValores(dados);
      qc.setQueryData(CHAVE_PREFERENCIAS_AVISO, dados);
      setAviso('Preferência salva.');
    },
  });

  const mudar = (campo: keyof PreferenciasAvisoPortal, marcado: boolean) => {
    if (!atuais) return;
    const anteriores = atuais;
    const novas = { ...atuais, [campo]: marcado };
    setValores(novas);
    setAviso('');
    salvar.mutate(novas, { onError: () => setValores(anteriores) });
  };

  return (
    <section
      aria-labelledby="portal-avisos-email"
      className="mb-6 rounded-card border border-border bg-surface p-4"
    >
      <h2 id="portal-avisos-email" className="mb-2 text-lg font-semibold">
        Avisos por e-mail
      </h2>
      <p className="mb-2 text-sm break-words">{TEXTO_AVISOS_SEMPRE}</p>
      <p className="mb-4 text-sm break-words">{TEXTO_CONTEUDO_EMAIL}</p>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {atuais && (
        <fieldset className="flex flex-col gap-1">
          <legend className="sr-only">Quais avisos por e-mail receber</legend>
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              className="size-5 shrink-0"
              checked={atuais.emailStatus}
              onChange={(e) => mudar('emailStatus', e.target.checked)}
            />
            <span className="break-words">Quando o status do meu chamado mudar</span>
          </label>
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              className="size-5 shrink-0"
              checked={atuais.emailResposta}
              onChange={(e) => mudar('emailResposta', e.target.checked)}
            />
            <span className="break-words">Quando a equipe responder o meu chamado</span>
          </label>
          {gestor && (
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                className="size-5 shrink-0"
                checked={atuais.avisosEquipe}
                aria-describedby="portal-avisos-equipe-ajuda"
                onChange={(e) => mudar('avisosEquipe', e.target.checked)}
              />
              <span className="break-words">Avisos dos chamados da minha equipe</span>
            </label>
          )}
          {gestor && (
            <p
              id="portal-avisos-equipe-ajuda"
              className="pl-8 text-sm break-words text-muted-foreground"
            >
              {TEXTO_AVISOS_EQUIPE}
            </p>
          )}
        </fieldset>
      )}
      {salvar.isError && (
        <Alerta tipo="erro" className="mt-4">
          Não foi possível salvar a preferência. Tente de novo.
        </Alerta>
      )}
      <p role="status" className="mt-4 min-h-5 text-sm font-medium">
        {aviso}
      </p>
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
