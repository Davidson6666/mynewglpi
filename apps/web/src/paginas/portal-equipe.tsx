import { convidarColegaSchema } from '@glpi/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, ErroDaApi, mensagemDeErro } from '@/lib/api';
import { formatarDataPortal } from '@/lib/utils';
import { Cabecalho } from './placeholders';

// "Minha equipe" (docs/etapa-4.md, step 6): only the customer manager reaches this page; the API
// enforces it too. Every action refetches the list, so the screen shows what the server kept.

const CHAVE_EQUIPE = ['equipe-cliente'] as const;

interface UnidadeRef {
  id: string;
  nome: string;
}

interface MembroEquipe {
  id: string;
  nome: string;
  email: string;
  ativo: boolean;
  ultimoLoginEm: string | null;
  eGestor: boolean;
  unidades: UnidadeRef[];
  podeDesativar: boolean;
}

interface ConvitePendenteEquipe {
  id: string;
  email: string;
  unidades: UnidadeRef[];
  criadoEm: string;
  expiraEm: string;
}

interface EquipeDaEmpresa {
  cliente: { id: string; nome: string };
  unidades: UnidadeRef[];
  membros: MembroEquipe[];
  convitesPendentes: ConvitePendenteEquipe[];
}

const MSG_NAO_DESATIVOU = 'Não foi possível desativar esta pessoa.';

/** Day and month only, as the pending invitations show them ("expira em 24/10"). */
function diaEMes(iso: string): string {
  return new Date(iso).toLocaleDateString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
  });
}

const listaUnidades = (unidades: UnidadeRef[]) =>
  unidades.length > 0 ? unidades.map((u) => u.nome).join(', ') : 'Nenhuma unidade';

export function PortalEquipe() {
  const q = useQuery({
    queryKey: CHAVE_EQUIPE,
    queryFn: () => api<EquipeDaEmpresa[]>('/api/equipe-cliente'),
  });

  return (
    <>
      <Cabecalho titulo="Minha equipe" />
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.length === 0 && <Vazio titulo="Você não gerencia nenhuma empresa." />}
      {q.data?.map((e) => (
        <Equipe key={e.cliente.id} equipe={e} />
      ))}
    </>
  );
}

function Equipe({ equipe: e }: { equipe: EquipeDaEmpresa }) {
  return (
    <section aria-labelledby={`equipe-${e.cliente.id}`} className="mb-10 flex flex-col gap-6">
      <h2 id={`equipe-${e.cliente.id}`} className="text-lg font-semibold break-words">
        {e.cliente.nome}
      </h2>
      <FormularioConvite equipe={e} />
      <ListaMembros equipe={e} />
      <ListaConvites equipe={e} />
    </section>
  );
}

/** Invitation form: e-mail and at least one unit. The answer is the same for any e-mail. */
function FormularioConvite({ equipe: e }: { equipe: EquipeDaEmpresa }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [unidadeIds, setUnidadeIds] = useState<string[]>([]);
  const [tentou, setTentou] = useState(false);
  const [sucesso, setSucesso] = useState<string | null>(null);

  const convidar = useMutation({
    mutationFn: (corpo: { email: string; clienteId: string; unidadeIds: string[] }) =>
      api<{ mensagem: string }>('/api/equipe-cliente/convites', { corpo }),
    onSuccess: async (resposta) => {
      setSucesso(resposta.mensagem);
      setEmail('');
      await qc.invalidateQueries({ queryKey: CHAVE_EQUIPE });
    },
    onError: () => setSucesso(null),
  });

  const dados = { email, clienteId: e.cliente.id, unidadeIds };
  const verificacao = convidarColegaSchema.safeParse(dados);
  const erroDoCampo = (campo: 'email' | 'unidadeIds') =>
    verificacao.error?.issues.find((i) => i.path[0] === campo)?.message;
  const erroEmail = tentou ? erroDoCampo('email') : undefined;
  const erroUnidades = tentou ? erroDoCampo('unidadeIds') : undefined;
  const erroApi = convidar.error instanceof ErroDaApi ? convidar.error : null;
  const erroEmailDaApi = erroApi?.campos.email;

  const enviar = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    setTentou(true);
    setSucesso(null);
    if (!verificacao.success || convidar.isPending) return;
    convidar.mutate({
      email: verificacao.data.email,
      clienteId: verificacao.data.clienteId,
      unidadeIds: verificacao.data.unidadeIds,
    });
  };

  const alternar = (id: string) =>
    setUnidadeIds((atual) => (atual.includes(id) ? atual.filter((x) => x !== id) : [...atual, id]));

  return (
    <section
      aria-labelledby={`convidar-${e.cliente.id}`}
      className="rounded-card border border-border p-4"
    >
      <h3 id={`convidar-${e.cliente.id}`} className="mb-3 font-semibold">
        Convidar colega
      </h3>
      {sucesso && (
        <Alerta tipo="sucesso" className="mb-4">
          <p role="status">{sucesso}</p>
        </Alerta>
      )}
      {erroApi && !erroEmailDaApi && (
        <Alerta tipo="erro" className="mb-4">
          {mensagemDeErro(erroApi)}
        </Alerta>
      )}
      <form noValidate onSubmit={enviar} className="flex flex-col gap-4">
        <Campo
          rotulo="E-mail"
          type="email"
          name="email"
          autoComplete="off"
          inputMode="email"
          value={email}
          onChange={(ev) => setEmail(ev.target.value)}
          erro={erroEmail ?? erroEmailDaApi}
        />
        <fieldset
          className="min-w-0"
          aria-describedby={erroUnidades ? `unidades-${e.cliente.id}-erro` : undefined}
        >
          <legend className="mb-1.5 font-medium">Unidades que a pessoa vai acessar</legend>
          {e.unidades.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhuma unidade liberada para a sua conta.
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              {e.unidades.map((u) => (
                <label
                  key={u.id}
                  className="flex min-h-11 cursor-pointer items-center gap-3 sm:min-h-9"
                >
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-accent"
                    checked={unidadeIds.includes(u.id)}
                    onChange={() => alternar(u.id)}
                  />
                  <span className="min-w-0 break-words">{u.nome}</span>
                </label>
              ))}
            </div>
          )}
          {erroUnidades && (
            <p id={`unidades-${e.cliente.id}-erro`} className="mt-1 text-xs text-destructive">
              {erroUnidades}
            </p>
          )}
        </fieldset>
        <div>
          <Button type="submit" className="w-full sm:w-auto" carregando={convidar.isPending}>
            Convidar colega
          </Button>
        </div>
      </form>
    </section>
  );
}

function ListaMembros({ equipe: e }: { equipe: EquipeDaEmpresa }) {
  const qc = useQueryClient();
  const [alvo, setAlvo] = useState<MembroEquipe | null>(null);
  const desativar = useMutation({
    mutationFn: (id: string) =>
      api<null>(`/api/equipe-cliente/usuarios/${id}/desativar`, { corpo: {} }),
    onSuccess: async () => {
      setAlvo(null);
      await qc.invalidateQueries({ queryKey: CHAVE_EQUIPE });
    },
  });
  const erroDesativar =
    desativar.error instanceof ErroDaApi && desativar.error.status === 404
      ? MSG_NAO_DESATIVOU
      : desativar.error
        ? mensagemDeErro(desativar.error)
        : null;

  return (
    <section aria-labelledby={`pessoas-equipe-${e.cliente.id}`}>
      <h3 id={`pessoas-equipe-${e.cliente.id}`} className="mb-3 font-semibold">
        Pessoas
      </h3>
      <ul className="flex flex-col gap-3">
        {e.membros.map((m) => (
          <li key={m.id} className="min-w-0 rounded-card border border-border px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium break-words">{m.nome}</span>
              {m.eGestor && (
                <span className="rounded-control border border-border bg-surface px-2 py-0.5 text-xs font-medium">
                  Gestor
                </span>
              )}
              {!m.ativo && (
                <span className="rounded-control bg-[var(--status-fechado-bg)] px-2 py-0.5 text-xs font-medium text-[var(--status-fechado-fg)]">
                  Desativado
                </span>
              )}
            </div>
            <p className="text-sm break-all text-muted-foreground">{m.email}</p>
            <p className="text-sm break-words">Unidades: {listaUnidades(m.unidades)}</p>
            <p className="text-sm text-muted-foreground">
              {m.ultimoLoginEm
                ? `Último acesso: ${formatarDataPortal(m.ultimoLoginEm)}`
                : 'Ainda não entrou'}
            </p>
            {m.podeDesativar && (
              <Button
                type="button"
                variante="destrutivo"
                className="mt-2 w-full sm:w-auto"
                disabled={desativar.isPending}
                onClick={() => setAlvo(m)}
              >
                Desativar
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Dialogo
        aberto={alvo !== null}
        aoFechar={() => setAlvo(null)}
        titulo={alvo ? `Desativar ${alvo.nome}?` : 'Desativar pessoa'}
      >
        <p className="mb-4 break-words">A pessoa perde o acesso agora.</p>
        {erroDesativar && (
          <Alerta tipo="erro" className="mb-4">
            {erroDesativar}
          </Alerta>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variante="secundario"
            className="w-full sm:w-auto"
            onClick={() => setAlvo(null)}
            disabled={desativar.isPending}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variante="destrutivo"
            className="w-full sm:w-auto"
            carregando={desativar.isPending}
            onClick={() => alvo && desativar.mutate(alvo.id)}
          >
            Sim, desativar
          </Button>
        </div>
      </Dialogo>
    </section>
  );
}

function ListaConvites({ equipe: e }: { equipe: EquipeDaEmpresa }) {
  return (
    <section aria-labelledby={`convites-${e.cliente.id}`}>
      <h3 id={`convites-${e.cliente.id}`} className="mb-3 font-semibold">
        Convites pendentes
      </h3>
      {e.convitesPendentes.length === 0 ? (
        <p className="text-muted-foreground">Nenhum convite pendente.</p>
      ) : (
        <ul className="divide-y divide-border rounded-card border border-border">
          {e.convitesPendentes.map((c) => (
            <li key={c.id} className="flex min-w-0 flex-col gap-0.5 px-4 py-3">
              <span className="font-medium break-all">{c.email}</span>
              <span className="text-sm break-words text-muted-foreground">
                Unidades: {listaUnidades(c.unidades)}
              </span>
              <span className="text-sm text-muted-foreground">expira em {diaEMes(c.expiraEm)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
