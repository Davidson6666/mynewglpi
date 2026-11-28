import type { ResumoDaFrota } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Campo, Selecao } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { formatarDataHora } from '@/lib/utils';
import { filtrarSemContato, type MinimoDeDias } from './frota-filtro';

// The fleet panel (docs/superpowers/specs/2026-11-28-operacao-da-frota-design.md, section 3): how many machines are in each version of the
// agent, which customers have stopped machines, and which machines have no contact (those that stopped talking apart from those that never
// did). Read only; admin and manager. No wide table: every block wraps on the phone.

function Numero({
  rotulo,
  valor,
  destaque,
}: {
  rotulo: string;
  valor: number;
  destaque?: boolean;
}) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p
        className={`text-2xl font-semibold ${destaque && valor > 0 ? 'text-destructive-text' : ''}`}
      >
        {valor}
      </p>
    </div>
  );
}

function textoDaParada(x: ResumoDaFrota['semContato'][number]): string {
  if (x.situacao === 'nunca_falou') return 'Nunca falou com o sistema';
  const dias = x.diasParada ?? 0;
  if (dias === 0) return 'Parou há algumas horas';
  return dias === 1 ? 'Parou há 1 dia' : `Parou há ${dias} dias`;
}

export function Frota() {
  const resumo = useQuery({
    queryKey: ['frota', 'resumo'],
    queryFn: () => api<ResumoDaFrota>('/api/frota/resumo'),
    refetchInterval: 60_000,
  });
  const [clienteId, setClienteId] = useState('');
  const [minimo, setMinimo] = useState<MinimoDeDias>('todos');
  const [busca, setBusca] = useState('');

  if (resumo.isPending) return <Carregando />;
  if (resumo.isError)
    return (
      <ErroAoCarregar
        mensagem={mensagemDeErro(resumo.error)}
        tentarDeNovo={() => void resumo.refetch()}
      />
    );
  const r = resumo.data;
  const lista = filtrarSemContato(r.semContato, { clienteId, minimo, busca });
  const maiorVersao = Math.max(1, ...r.porVersao.map((v) => v.maquinas));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Frota</h1>
        <p className="text-sm text-muted-foreground">
          Atualizado em {formatarDataHora(r.geradoEm)}. A tela se atualiza sozinha a cada minuto.
        </p>
      </div>

      <section aria-label="Totais" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Numero rotulo="Máquinas" valor={r.totais.maquinas} />
        <Numero rotulo="Com agente" valor={r.totais.comAgente} />
        <Numero rotulo="Online" valor={r.totais.online} />
        <Numero rotulo="Offline" valor={r.totais.offline} destaque />
        <Numero rotulo="Nunca falaram" valor={r.totais.nuncaFalaram} destaque />
        <Numero rotulo="Sem agente" valor={r.totais.semAgente} />
      </section>

      <section aria-label="Por versão do agente" className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Por versão do agente</h2>
        {r.porVersao.length === 0 ? (
          <Vazio titulo="Nenhuma máquina com agente ainda." />
        ) : (
          <ul className="flex flex-col gap-2">
            {r.porVersao.map((v) => (
              <li key={v.versao} className="flex flex-col gap-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                  <span className="font-medium">
                    {v.versao === 'desconhecida' ? 'Versão desconhecida' : `Versão ${v.versao}`}
                  </span>
                  <span className="text-muted-foreground">
                    {v.maquinas} máquina(s) · {v.online} online ·{' '}
                    {v.percentual.toLocaleString('pt-BR')}%
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${(v.maquinas / maiorVersao) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Por cliente" className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Por cliente</h2>
        {r.porCliente.length === 0 ? (
          <Vazio titulo="Nenhum cliente com máquinas." />
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {r.porCliente.map((c) => (
              <li key={c.clienteId} className="flex flex-col gap-1 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <strong className="break-words">{c.clienteNome}</strong>
                  <span className="text-sm text-muted-foreground">
                    {c.maquinas} máquina(s) · {c.comAgente} com agente
                  </span>
                </div>
                {c.comAgente === 0 ? (
                  <p className="text-sm text-muted-foreground">Nenhuma máquina com agente ainda.</p>
                ) : (
                  <p className="text-sm">
                    {c.online} online · {c.offline} offline
                    {c.offlineMais1Dia > 0 && (
                      <span className="text-destructive-text">
                        {' '}
                        · {c.offlineMais1Dia} parada(s) há mais de 1 dia
                      </span>
                    )}
                    {c.offlineMais7Dias > 0 && (
                      <span className="text-destructive-text">
                        {' '}
                        · {c.offlineMais7Dias} há mais de 7 dias
                      </span>
                    )}
                  </p>
                )}
                {c.versoes.length > 0 && (
                  <p className="text-xs text-muted-foreground">Versões: {c.versoes.join(', ')}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Sem contato" className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">Sem contato ({r.semContato.length})</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Selecao
            rotulo="Cliente"
            value={clienteId}
            onChange={(e) => setClienteId(e.target.value)}
          >
            <option value="">Todos os clientes</option>
            {r.porCliente.map((c) => (
              <option key={c.clienteId} value={c.clienteId}>
                {c.clienteNome}
              </option>
            ))}
          </Selecao>
          <Selecao
            rotulo="Parada há"
            value={minimo}
            onChange={(e) => setMinimo(e.target.value as MinimoDeDias)}
          >
            <option value="todos">Qualquer tempo</option>
            <option value="mais_1_dia">Mais de 1 dia</option>
            <option value="mais_7_dias">Mais de 7 dias</option>
          </Selecao>
          <Campo
            rotulo="Nome da máquina"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            autoComplete="off"
          />
        </div>
        {lista.length === 0 ? (
          <Vazio
            titulo={
              r.semContato.length === 0
                ? 'Nenhuma máquina sem contato. Tudo certo.'
                : 'Nenhuma máquina com esse filtro.'
            }
          />
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {lista.map((x) => (
              <li key={x.maquinaId} className="flex flex-col gap-0.5 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <strong className="break-words">{x.nome}</strong>
                  <span className="text-sm text-muted-foreground">{x.clienteNome}</span>
                </div>
                <p className="text-sm">
                  {textoDaParada(x)}
                  {x.ultimoContatoEm && (
                    <span className="text-muted-foreground">
                      {' '}
                      · último contato {formatarDataHora(x.ultimoContatoEm)}
                    </span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  Agente {x.versao === 'desconhecida' ? 'de versão desconhecida' : x.versao}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
