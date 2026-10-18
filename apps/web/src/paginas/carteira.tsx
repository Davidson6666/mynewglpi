import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Selecao, classeInput } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { Carteira as DadosCarteira } from '@/lib/tipos';
import { cn } from '@/lib/utils';
import { Cabecalho } from './placeholders';

export function Carteira() {
  const q = useQuery({
    queryKey: ['carteira'],
    queryFn: () => api<DadosCarteira>('/api/carteira'),
  });
  const [selecionado, setSelecionado] = useState<string | null>(null);

  return (
    <>
      <Cabecalho titulo="Carteira dos técnicos" />
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.tecnicos.length === 0 && (
        <Vazio titulo="Nenhum técnico cadastrado">Convide técnicos pela tela de usuários.</Vazio>
      )}
      {q.data && q.data.tecnicos.length > 0 && (
        <Conteudo
          dados={q.data}
          selecionado={selecionado ?? q.data.tecnicos[0]?.id ?? ''}
          aoSelecionar={setSelecionado}
        />
      )}
    </>
  );
}

function Conteudo({
  dados,
  selecionado,
  aoSelecionar,
}: {
  dados: DadosCarteira;
  selecionado: string;
  aoSelecionar: (id: string) => void;
}) {
  const tecnico = dados.tecnicos.find((t) => t.id === selecionado);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[16rem_minmax(0,1fr)]">
      {/* Phones: a select. Larger screens: the list beside the customers. */}
      <Selecao
        rotulo="Técnico"
        value={selecionado}
        onChange={(e) => aoSelecionar(e.target.value)}
        className="md:hidden"
      >
        {dados.tecnicos.map((t) => (
          <option key={t.id} value={t.id}>
            {t.nome} ({t.clienteIds.length})
          </option>
        ))}
      </Selecao>
      <nav aria-label="Técnicos" className="hidden md:block">
        <ul className="flex flex-col gap-1">
          {dados.tecnicos.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => aoSelecionar(t.id)}
                aria-current={t.id === selecionado ? 'true' : undefined}
                className={cn(
                  'w-full rounded-control px-3 py-2 text-left',
                  t.id === selecionado ? 'bg-accent text-accent-foreground' : 'hover:bg-surface',
                )}
              >
                <span className="block truncate font-medium">{t.nome}</span>
                <span className="block text-xs opacity-80">
                  {t.clienteIds.length} {t.clienteIds.length === 1 ? 'cliente' : 'clientes'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {tecnico && <ListaClientes key={tecnico.id} tecnico={tecnico} clientes={dados.clientes} />}
    </div>
  );
}

function ListaClientes({
  tecnico,
  clientes,
}: {
  tecnico: DadosCarteira['tecnicos'][number];
  clientes: DadosCarteira['clientes'];
}) {
  const [marcados, setMarcados] = useState<string[]>(tecnico.clienteIds);
  const [filtro, setFiltro] = useState('');
  const [salvo, setSalvo] = useState(false);
  const envio = useEnvio(
    (clienteIds: string[]) =>
      api(`/api/carteira/${tecnico.id}`, { metodo: 'PUT', corpo: { clienteIds } }),
    [['carteira'], ['clientes']],
    () => setSalvo(true),
  );
  const f = filtro.trim().toLowerCase();
  const visiveis = f
    ? clientes.filter(
        (c) => c.nome.toLowerCase().includes(f) || c.codigoCliente.toLowerCase().includes(f),
      )
    : clientes;
  const alterado =
    marcados.length !== tecnico.clienteIds.length ||
    marcados.some((id) => !tecnico.clienteIds.includes(id));

  return (
    <section className="rounded-card border border-border p-4" aria-labelledby="titulo-carteira">
      <h2 id="titulo-carteira" className="mb-1 font-semibold break-words">
        Clientes de {tecnico.nome}
      </h2>
      <p className="mb-3 text-xs text-muted-foreground">
        {marcados.length} {marcados.length === 1 ? 'cliente marcado' : 'clientes marcados'}. Tirar
        um cliente da carteira não apaga histórico.
      </p>
      <label htmlFor="filtro-carteira" className="sr-only">
        Filtrar clientes
      </label>
      <input
        id="filtro-carteira"
        type="search"
        placeholder="Filtrar por nome ou código"
        value={filtro}
        onChange={(e) => setFiltro(e.target.value)}
        className={cn(classeInput, 'mb-3')}
      />
      {/* min-w-0: a fieldset never shrinks below its widest line otherwise, and a long customer name would widen the whole page on a phone. */}
      <fieldset className="mb-4 flex max-h-[50dvh] min-w-0 flex-col gap-1 overflow-y-auto">
        <legend className="sr-only">Clientes da carteira</legend>
        {visiveis.map((c) => (
          <label key={c.id} className="flex min-h-9 items-center gap-2">
            <input
              type="checkbox"
              checked={marcados.includes(c.id)}
              onChange={(e) => {
                setSalvo(false);
                setMarcados((m) => (e.target.checked ? [...m, c.id] : m.filter((x) => x !== c.id)));
              }}
            />
            <span className="min-w-0 flex-1 truncate">{c.nome}</span>
            <span className="font-mono text-xs text-muted-foreground">{c.codigoCliente}</span>
          </label>
        ))}
        {visiveis.length === 0 && (
          <p className="text-muted-foreground">Nenhum cliente encontrado.</p>
        )}
      </fieldset>
      {envio.error && (
        <Alerta tipo="erro" className="mb-3">
          {mensagemDeErro(envio.error)}
        </Alerta>
      )}
      {salvo && !alterado && (
        <Alerta tipo="sucesso" className="mb-3">
          Carteira salva.
        </Alerta>
      )}
      <Button
        onClick={() => envio.mutate(marcados)}
        carregando={envio.isPending}
        disabled={!alterado}
      >
        Salvar carteira
      </Button>
    </section>
  );
}
