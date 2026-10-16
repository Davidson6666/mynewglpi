import {
  DEFINICAO_PERFIS,
  PERMISSOES,
  ROTULO_PERMISSAO,
  type Perfil,
  type Permissao,
} from '@glpi/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { classeInput } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useSessao } from '@/lib/sessao';
import type { PerfilDisponivel, UsuarioDetalhado } from '@/lib/tipos';
import { formatarDataHora } from '@/lib/utils';

export function UsuarioDetalhe() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['usuarios', id],
    queryFn: () => api<UsuarioDetalhado>(`/api/usuarios/${id}`),
  });

  return (
    <>
      <Link
        to="/usuarios"
        className="mb-4 inline-flex items-center gap-1 no-underline hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Usuários
      </Link>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && <Conteudo u={q.data} />}
    </>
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

function Conteudo({ u }: { u: UsuarioDetalhado }) {
  const { data: eu } = useSessao();
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold break-words">{u.nome}</h1>
        <p className="break-all text-muted-foreground">{u.email}</p>
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-4">
        <Dado rotulo="Tipo">{u.tipo === 'equipe' ? 'Equipe' : 'Cliente'}</Dado>
        <Dado rotulo="Situação">{u.ativo ? 'Ativo' : 'Desativado'}</Dado>
        <Dado rotulo="Verificação em duas etapas">{u.mfaAtivo ? 'Ativa' : 'Não ativada'}</Dado>
        <Dado rotulo="Último acesso">{formatarDataHora(u.ultimoLoginEm)}</Dado>
      </dl>
      {eu?.id === u.id ? (
        <Alerta tipo="info">
          Este é o seu usuário. Para mudar seus perfis ou permissões, peça a outro administrador.
        </Alerta>
      ) : (
        <>
          <EditarPerfis u={u} />
          <EditarPermissoes u={u} />
          <Acoes u={u} />
        </>
      )}
    </div>
  );
}

function Dado({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

function useSalvar<T>(caminho: string, metodo: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (corpo: T) => api(caminho, { metodo, corpo }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['usuarios'] }),
  });
}

function EditarPerfis({ u }: { u: UsuarioDetalhado }) {
  const perfis = useQuery({
    queryKey: ['perfis'],
    queryFn: () => api<PerfilDisponivel[]>('/api/perfis'),
  });
  const salvar = useSalvar<{ perfis: Perfil[] }>(`/api/usuarios/${u.id}/perfis`, 'PUT');
  const [marcados, setMarcados] = useState<Perfil[]>(u.perfis);
  const opcoes = perfis.data?.filter((p) => p.tipo === u.tipo) ?? [];

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    salvar.mutate({ perfis: marcados });
  };

  return (
    <Secao titulo="Perfis">
      <form onSubmit={enviar} className="flex flex-col gap-3">
        {perfis.isPending && <Carregando />}
        <fieldset className="flex flex-col gap-1">
          <legend className="sr-only">Perfis do usuário</legend>
          {opcoes.map((p) => (
            <label key={p.codigo} className="flex min-h-9 items-center gap-2">
              <input
                type="checkbox"
                checked={marcados.includes(p.codigo)}
                disabled={!p.podeConceder}
                onChange={(e) =>
                  setMarcados((m) =>
                    e.target.checked ? [...m, p.codigo] : m.filter((x) => x !== p.codigo),
                  )
                }
              />
              {p.nome}
            </label>
          ))}
        </fieldset>
        {salvar.isError && <Alerta tipo="erro">{mensagemDeErro(salvar.error)}</Alerta>}
        {salvar.isSuccess && <Alerta tipo="sucesso">Perfis salvos.</Alerta>}
        <Button
          type="submit"
          className="self-start"
          carregando={salvar.isPending}
          disabled={marcados.length === 0}
        >
          Salvar perfis
        </Button>
      </form>
    </Secao>
  );
}

type Ajuste = 'perfil' | 'conceder' | 'remover';

function EditarPermissoes({ u }: { u: UsuarioDetalhado }) {
  const salvar = useSalvar<{ individuais: { permissao: Permissao; concedida: boolean }[] }>(
    `/api/usuarios/${u.id}/permissoes`,
    'PUT',
  );
  const inicial = Object.fromEntries(
    u.individuais.map((i) => [i.permissao, i.concedida ? 'conceder' : 'remover']),
  ) as Partial<Record<Permissao, Ajuste>>;
  const [ajustes, setAjustes] = useState(inicial);
  const doPerfil = new Set(u.perfis.flatMap((p) => DEFINICAO_PERFIS[p].permissoes));

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    salvar.mutate({
      individuais: PERMISSOES.flatMap((p) => {
        const a = ajustes[p];
        return a && a !== 'perfil' ? [{ permissao: p, concedida: a === 'conceder' }] : [];
      }),
    });
  };

  return (
    <Secao titulo="Permissões individuais">
      <p className="mb-3 text-muted-foreground">
        Ajustes valem só para este usuário. "Remover" vence a permissão do perfil.
      </p>
      <form onSubmit={enviar} className="flex flex-col gap-3">
        <ul className="divide-y divide-border">
          {PERMISSOES.map((p) => {
            const a = ajustes[p] ?? 'perfil';
            const efetiva = a === 'perfil' ? doPerfil.has(p) : a === 'conceder';
            const id = `permissao-${p}`;
            return (
              <li key={p} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:gap-4">
                <label htmlFor={id} className="min-w-0 flex-1">
                  {ROTULO_PERMISSAO[p]}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {efetiva ? '(tem)' : '(não tem)'}
                  </span>
                </label>
                <select
                  id={id}
                  value={a}
                  onChange={(e) => setAjustes((x) => ({ ...x, [p]: e.target.value as Ajuste }))}
                  className={`${classeInput} sm:w-48`}
                >
                  <option value="perfil">
                    Padrão do perfil ({doPerfil.has(p) ? 'tem' : 'não tem'})
                  </option>
                  <option value="conceder">Conceder</option>
                  <option value="remover">Remover</option>
                </select>
              </li>
            );
          })}
        </ul>
        {salvar.isError && <Alerta tipo="erro">{mensagemDeErro(salvar.error)}</Alerta>}
        {salvar.isSuccess && <Alerta tipo="sucesso">Permissões salvas.</Alerta>}
        <Button type="submit" className="self-start" carregando={salvar.isPending}>
          Salvar permissões
        </Button>
      </form>
    </Secao>
  );
}

function Acoes({ u }: { u: UsuarioDetalhado }) {
  const [confirmar, setConfirmar] = useState<'ativo' | 'acesso' | null>(null);
  const alternar = useSalvar<object>(
    `/api/usuarios/${u.id}/${u.ativo ? 'desativar' : 'reativar'}`,
    'POST',
  );
  const redefinir = useSalvar<object>(`/api/usuarios/${u.id}/redefinir-acesso`, 'POST');
  const fechar = () => setConfirmar(null);

  return (
    <Secao titulo="Acesso">
      <div className="flex flex-wrap gap-2">
        <Button
          variante={u.ativo ? 'destrutivo' : 'secundario'}
          onClick={() => setConfirmar('ativo')}
        >
          {u.ativo ? 'Desativar acesso' : 'Reativar acesso'}
        </Button>
        {u.ativo && (
          <Button variante="secundario" onClick={() => setConfirmar('acesso')}>
            Redefinir acesso
          </Button>
        )}
      </div>
      {redefinir.isSuccess && (
        <Alerta tipo="sucesso" className="mt-3">
          Acesso redefinido. Enviamos um link para {u.email} criar uma nova senha.
        </Alerta>
      )}
      {(alternar.isError || redefinir.isError) && (
        <Alerta tipo="erro" className="mt-3">
          {mensagemDeErro(alternar.error ?? redefinir.error)}
        </Alerta>
      )}

      <Dialogo
        aberto={confirmar === 'ativo'}
        aoFechar={fechar}
        titulo={u.ativo ? 'Desativar acesso?' : 'Reativar acesso?'}
      >
        <p className="mb-4">
          {u.ativo
            ? `${u.nome} perde o acesso na hora, inclusive em sessões abertas. O histórico continua guardado.`
            : `${u.nome} volta a poder entrar com a senha atual.`}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variante="secundario" onClick={fechar}>
            Cancelar
          </Button>
          <Button
            variante={u.ativo ? 'destrutivo' : 'primario'}
            carregando={alternar.isPending}
            onClick={() => alternar.mutate({}, { onSettled: fechar })}
          >
            {u.ativo ? 'Desativar' : 'Reativar'}
          </Button>
        </div>
      </Dialogo>

      <Dialogo aberto={confirmar === 'acesso'} aoFechar={fechar} titulo="Redefinir acesso?">
        <p className="mb-4">
          Encerra as sessões abertas, desativa a verificação em duas etapas e envia para {u.email}{' '}
          um link para criar uma nova senha.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variante="secundario" onClick={fechar}>
            Cancelar
          </Button>
          <Button
            carregando={redefinir.isPending}
            onClick={() => redefinir.mutate({}, { onSettled: fechar })}
          >
            Redefinir acesso
          </Button>
        </div>
      </Dialogo>
    </Secao>
  );
}
