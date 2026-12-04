import { MAX_AJUSTES_LOTE, ROTULO_AJUSTE, type IdDeAjuste, type PacoteDeAjustes } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo, Selecao } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { ClienteResumo } from '@/lib/tipos';
import { EscolherAjustes } from './escolher-ajustes';

export const CHAVE_PACOTES = ['pacotes-ajustes'];

/** The list of packages, shared by this section and by the "Novo lote" window. */
export function usePacotes() {
  return useQuery({ queryKey: CHAVE_PACOTES, queryFn: () => api<PacoteDeAjustes[]>('/api/pacotes-ajustes') });
}

const textoDosAjustes = (ids: IdDeAjuste[]) => ids.map((id) => ROTULO_AJUSTE[id]).join(' · ');

function FormularioDoPacote({ pacote, aoFechar }: { pacote: PacoteDeAjustes | null; aoFechar: () => void }) {
  const clientes = useQuery({ queryKey: ['clientes', ''], queryFn: () => api<ClienteResumo[]>('/api/clientes') });
  const [nome, setNome] = useState(pacote?.nome ?? '');
  const [clienteId, setClienteId] = useState(pacote?.clienteId ?? '');
  const [ajustes, setAjustes] = useState<IdDeAjuste[]>(pacote?.ajustes ?? []);
  const [erro, setErro] = useState<string | null>(null);
  const envio = useEnvio(
    (corpo: { nome: string; clienteId: string | null; ajustes: IdDeAjuste[] }) =>
      pacote
        ? api<PacoteDeAjustes>(`/api/pacotes-ajustes/${pacote.id}`, { metodo: 'PUT', corpo })
        : api<PacoteDeAjustes>('/api/pacotes-ajustes', { corpo }),
    [CHAVE_PACOTES],
    aoFechar,
  );

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (nome.trim() === '') return setErro('Dê um nome ao pacote.');
    if (ajustes.length === 0) return setErro('Escolha pelo menos um ajuste.');
    setErro(null);
    envio.mutate({ nome: nome.trim(), clienteId: clienteId === '' ? null : clienteId, ajustes });
  };

  return (
    <form onSubmit={enviar} className="flex flex-col gap-3" noValidate>
      <Campo rotulo="Nome do pacote" value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} autoComplete="off" />
      <Selecao rotulo="Serve a" value={clienteId} onChange={(e) => setClienteId(e.target.value)}>
        <option value="">Todos os clientes (geral)</option>
        {(clientes.data ?? [])
          .filter((c) => c.ativo || c.id === pacote?.clienteId)
          .map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
      </Selecao>
      <div>
        <p className="mb-1 font-medium">Ajustes do pacote</p>
        <EscolherAjustes marcados={ajustes} aoMudar={setAjustes} />
      </div>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variante="secundario" onClick={aoFechar}>
          Cancelar
        </Button>
        <Button type="submit" carregando={envio.isPending}>
          Salvar pacote
        </Button>
      </div>
    </form>
  );
}

/**
 * The packages of tweaks: a name and an ordered list of tweaks, saved to be launched in a batch. Only who may apply tweaks
 * (administrator and manager) creates, edits and deletes; the technician only reads.
 */
export function Pacotes({ pode }: { pode: boolean }) {
  const q = usePacotes();
  // "novo" opens an empty form; a package opens it filled in.
  const [editando, setEditando] = useState<PacoteDeAjustes | 'novo' | null>(null);
  const [apagando, setApagando] = useState<PacoteDeAjustes | null>(null);
  const apagar = useEnvio(
    (id: string) => api(`/api/pacotes-ajustes/${id}`, { metodo: 'DELETE' }),
    [CHAVE_PACOTES],
    () => setApagando(null),
  );

  return (
    <section aria-labelledby="titulo-pacotes" className="rounded-card border border-border bg-background p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="titulo-pacotes" className="text-base font-semibold">
          Pacotes
        </h2>
        {pode && (
          <Button variante="secundario" tamanho="pequeno" onClick={() => setEditando('novo')}>
            Novo pacote
          </Button>
        )}
      </div>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        Um pacote é uma lista de ajustes do Windows com nome (até {MAX_AJUSTES_LOTE}). Um lote usa o pacote como ele está na hora de lançar: mudar ou apagar o
        pacote depois não mexe em lote que já saiu.
      </p>
      {q.isPending && <Carregando />}
      {q.isError && <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />}
      {q.data && q.data.length === 0 && <p className="mt-3 text-sm text-muted-foreground">Nenhum pacote ainda.</p>}
      {q.data && q.data.length > 0 && (
        <ul className="mt-3 flex flex-col divide-y divide-border">
          {q.data.map((p) => (
            <li key={p.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">{p.nome}</p>
                <p className="text-xs text-muted-foreground">
                  {p.clienteNome ?? 'Geral (todos os clientes)'} · {p.ajustes.length} {p.ajustes.length === 1 ? 'ajuste' : 'ajustes'}
                </p>
                <details className="text-xs text-muted-foreground">
                  <summary className="w-fit cursor-pointer text-foreground underline underline-offset-2">Ver ajustes</summary>
                  <p className="mt-1 break-words">{textoDosAjustes(p.ajustes)}</p>
                </details>
              </div>
              {pode && (
                <div className="flex gap-2">
                  <Button variante="secundario" tamanho="pequeno" onClick={() => setEditando(p)}>
                    Editar
                  </Button>
                  <Button variante="secundario" tamanho="pequeno" onClick={() => setApagando(p)}>
                    Apagar
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialogo aberto={editando !== null} aoFechar={() => setEditando(null)} titulo={editando === 'novo' || editando === null ? 'Novo pacote' : 'Editar pacote'}>
        {editando !== null && <FormularioDoPacote pacote={editando === 'novo' ? null : editando} aoFechar={() => setEditando(null)} />}
      </Dialogo>

      <Dialogo aberto={apagando !== null} aoFechar={() => setApagando(null)} titulo="Apagar este pacote?">
        {apagando && (
          <div className="flex flex-col gap-4">
            <p>
              O pacote <strong className="break-words">{apagando.nome}</strong> some da lista. Lotes que já usaram esse pacote continuam como estão.
            </p>
            {apagar.erroGeral && <Alerta tipo="erro">{mensagemDeErro(apagar.erroGeral)}</Alerta>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variante="secundario" onClick={() => setApagando(null)}>
                Voltar
              </Button>
              <Button carregando={apagar.isPending} onClick={() => apagar.mutate(apagando.id)}>
                Apagar pacote
              </Button>
            </div>
          </div>
        )}
      </Dialogo>
    </section>
  );
}
