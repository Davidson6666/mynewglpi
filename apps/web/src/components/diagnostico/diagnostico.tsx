import {
  CODIGOS_DE_EVENTO,
  ROTULO_NIVEL_DIAGNOSTICO,
  type EventoDeDiagnostico,
  type NivelDiagnostico,
  type Receita,
  type RespostaDoCodigoDeInstalacao,
} from '@glpi/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CircleAlert, Info, TriangleAlert } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo, Selecao } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import type { ClienteResumo } from '@/lib/tipos';
import { cn, formatarDataHora } from '@/lib/utils';

// Diagnosis (David, 2026-11-15; docs/superpowers/specs/2026-11-15-diagnostico-e-logs-design.md): the problems the agents reported, each with the
// cause and the step-by-step fix, plus a box for the code the installer shows. Team only.

const ESTILO_NIVEL: Record<NivelDiagnostico, { classe: string; Icone: typeof Info }> = {
  info: { classe: 'bg-surface text-foreground border border-border', Icone: Info },
  aviso: {
    classe: 'bg-[var(--status-aguardando-bg)] text-[var(--status-aguardando-fg)]',
    Icone: TriangleAlert,
  },
  erro: { classe: 'bg-destructive-surface text-destructive-text', Icone: CircleAlert },
};

function EtiquetaDoNivel({ nivel }: { nivel: NivelDiagnostico }) {
  const { classe, Icone } = ESTILO_NIVEL[nivel];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-control px-2 py-0.5 text-xs font-medium',
        classe,
      )}
    >
      <Icone className="size-3.5" aria-hidden />
      {ROTULO_NIVEL_DIAGNOSTICO[nivel]}
    </span>
  );
}

/** The cause and the numbered steps of a recipe. */
export function CorpoDaReceita({ r }: { r: Receita }) {
  return (
    <div className="flex flex-col gap-3">
      {!r.validada && (
        <Alerta tipo="aviso">
          Receita ainda não testada numa máquina de verdade. Siga com atenção e avise o David se
          algo for diferente.
        </Alerta>
      )}
      <div>
        <h4 className="text-sm font-semibold">Por que acontece</h4>
        <p className="text-sm">{r.causa}</p>
      </div>
      <div>
        <h4 className="text-sm font-semibold">O que fazer</h4>
        <ol className="mt-1 flex list-decimal flex-col gap-2 pl-5 text-sm">
          {r.passos.map((p) => (
            <li key={p.fazer} className="break-words">
              {p.fazer}
              {p.esperado && (
                <span className="mt-0.5 block text-muted-foreground">
                  Deve aparecer: {p.esperado}
                </span>
              )}
            </li>
          ))}
        </ol>
      </div>
      <div>
        <h4 className="text-sm font-semibold">Se não resolver</h4>
        <p className="text-sm">{r.seNaoResolver}</p>
      </div>
    </div>
  );
}

function ReceitaDoCodigo({ codigo }: { codigo: string }) {
  const q = useQuery({
    queryKey: ['diagnostico-receita', codigo],
    queryFn: () => api<Receita>(`/api/diagnostico/codigos/${codigo}`),
    staleTime: 3_600_000,
  });
  if (q.isPending) return <Carregando />;
  if (q.isError) return <p className="text-sm text-destructive">{mensagemDeErro(q.error)}</p>;
  return <CorpoDaReceita r={q.data} />;
}

function LinhaDoEvento({ e, comMaquina }: { e: EventoDeDiagnostico; comMaquina: boolean }) {
  const [aberta, setAberta] = useState(false);
  return (
    <li className="px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-60">
          <p className="break-words font-medium">{e.titulo}</p>
          <p className="text-xs text-muted-foreground">
            {formatarDataHora(e.ocorridoEm)}
            {comMaquina && e.maquina && (
              <>
                {' · '}
                <Link to={`/maquinas/${e.maquinaId}`} className="underline">
                  {e.maquina}
                </Link>
                {e.cliente && ` · ${e.cliente}`}
              </>
            )}
            <span className="ml-2 font-mono">{e.codigo}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <EtiquetaDoNivel nivel={e.nivel} />
          {e.temReceita && (
            <Button variante="secundario" tamanho="pequeno" onClick={() => setAberta((v) => !v)}>
              {aberta ? 'Esconder o passo a passo' : 'Ver o passo a passo'}
            </Button>
          )}
        </div>
      </div>
      {aberta && (
        <div className="mt-3 border-t border-border pt-3">
          <ReceitaDoCodigo codigo={e.codigo} />
        </div>
      )}
    </li>
  );
}

/** The section of the Agent tab of a machine. The reading is audited, so it opens only when asked. */
export function DiagnosticoDaMaquina({ maquinaId }: { maquinaId: string }) {
  const [ver, setVer] = useState(false);
  const q = useQuery({
    queryKey: ['diagnostico-maquina', maquinaId],
    queryFn: () => api<EventoDeDiagnostico[]>(`/api/maquinas/${maquinaId}/diagnostico`),
    enabled: ver,
  });
  return (
    <section aria-labelledby="diagnostico-titulo" className="flex flex-col gap-3">
      <h2 id="diagnostico-titulo" className="text-base font-semibold">
        Diagnóstico
      </h2>
      {!ver ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button variante="secundario" onClick={() => setVer(true)}>
            Ver problemas do agente
          </Button>
          <span className="text-xs text-muted-foreground">
            Últimos 30 dias. A consulta fica registrada.
          </span>
        </div>
      ) : q.isPending ? (
        <Carregando />
      ) : q.isError ? (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <Vazio titulo="Nenhum problema registrado nos últimos 30 dias">
          O agente só registra quando algo dá errado. Se a máquina não manda dados e aqui está
          vazio, o agente pode nem ter conseguido se conectar: veja o código da instalação em
          "Problemas".
        </Vazio>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
          {q.data.map((e) => (
            <LinhaDoEvento key={e.id} e={e} comMaquina={false} />
          ))}
        </ul>
      )}
    </section>
  );
}

function DiagnosticarCodigo() {
  const [codigo, setCodigo] = useState('');
  const consulta = useMutation({
    mutationFn: (c: string) =>
      api<RespostaDoCodigoDeInstalacao>('/api/diagnostico/codigo-de-instalacao', {
        corpo: { codigo: c },
      }),
  });
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (codigo.trim()) consulta.mutate(codigo);
  };
  return (
    <section
      className="rounded-card border border-border p-4"
      aria-labelledby="diagnosticar-titulo"
    >
      <h2 id="diagnosticar-titulo" className="mb-1 font-semibold">
        Diagnosticar o código do instalador
      </h2>
      <p className="mb-3 text-xs text-muted-foreground">
        Quando a instalação falha, o instalador mostra um código (por exemplo{' '}
        <span className="font-mono">gravar_endereco-5</span>). Digite aqui para ver o motivo e o
        passo a passo, sem abrir o arquivo de log.
      </p>
      <form onSubmit={enviar} className="flex flex-wrap items-end gap-3">
        <Campo
          rotulo="Código mostrado pelo instalador"
          className="min-w-60 flex-1"
          value={codigo}
          maxLength={80}
          onChange={(e) => setCodigo(e.target.value)}
          placeholder="gravar_endereco-5"
        />
        <Button type="submit" carregando={consulta.isPending} disabled={!codigo.trim()}>
          Ver o passo a passo
        </Button>
      </form>
      {consulta.isError && (
        <Alerta tipo="erro" className="mt-3">
          {mensagemDeErro(consulta.error)}
        </Alerta>
      )}
      {consulta.data && (
        <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4">
          <h3 className="font-semibold">{consulta.data.receita.titulo}</h3>
          {consulta.data.erroDoWindows && (
            <Alerta tipo="info">O Windows respondeu: {consulta.data.erroDoWindows}</Alerta>
          )}
          <CorpoDaReceita r={consulta.data.receita} />
        </div>
      )}
    </section>
  );
}

/** The page "Problemas": the code box and the events of the portfolio. */
export function PaginaDeProblemas() {
  const [clienteId, setClienteId] = useState('');
  const [codigo, setCodigo] = useState('');
  const [dias, setDias] = useState('7');
  const clientes = useQuery({
    queryKey: ['clientes-para-filtro'],
    queryFn: () => api<ClienteResumo[]>('/api/clientes'),
  });
  const consulta = new URLSearchParams({ dias });
  if (clienteId) consulta.set('clienteId', clienteId);
  if (codigo) consulta.set('codigo', codigo);
  const q = useQuery({
    queryKey: ['diagnostico-eventos', clienteId, codigo, dias],
    queryFn: () => api<EventoDeDiagnostico[]>(`/api/diagnostico/eventos?${consulta.toString()}`),
    refetchInterval: 60_000,
  });
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">Problemas</h1>
      <DiagnosticarCodigo />
      <section aria-labelledby="eventos-titulo" className="flex flex-col gap-3">
        <h2 id="eventos-titulo" className="font-semibold">
          O que os agentes reportaram
        </h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Selecao
            rotulo="Cliente"
            value={clienteId}
            onChange={(e) => setClienteId(e.target.value)}
          >
            <option value="">Todos</option>
            {(clientes.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </Selecao>
          <Selecao rotulo="Problema" value={codigo} onChange={(e) => setCodigo(e.target.value)}>
            <option value="">Todos</option>
            {CODIGOS_DE_EVENTO.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Selecao>
          <Selecao rotulo="Período" value={dias} onChange={(e) => setDias(e.target.value)}>
            <option value="1">Último dia</option>
            <option value="7">Últimos 7 dias</option>
            <option value="30">Últimos 30 dias</option>
          </Selecao>
        </div>
        {q.isPending ? (
          <Carregando />
        ) : q.isError ? (
          <ErroAoCarregar
            mensagem={mensagemDeErro(q.error)}
            tentarDeNovo={() => void q.refetch()}
          />
        ) : q.data.length === 0 ? (
          <Vazio titulo="Nenhum problema no período">
            O agente só registra quando algo dá errado. Máquina sem agente ou que nunca se cadastrou
            não aparece aqui: use o código do instalador acima.
          </Vazio>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
            {q.data.map((e) => (
              <LinhaDoEvento key={e.id} e={e} comMaquina />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
