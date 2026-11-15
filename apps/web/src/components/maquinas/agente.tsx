import {
  HORAS_VALIDADE_CODIGO,
  ROTULO_ESTADO_AGENTE,
  type AgenteDaMaquina,
  type CodigoInstalacaoGerado,
  type InventarioDaMaquina,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Copiar } from '@/components/ui/copiar';
import { Dialogo } from '@/components/ui/dialogo';
import {
  BotaoDesinstalar,
  BotoesDoServico,
  usePodeMexer,
} from '@/components/maquinas/acoes-do-inventario';
import { DiagnosticoDaMaquina } from '@/components/diagnostico/diagnostico';
import { formatarBytes } from '@/components/maquinas/especificacoes';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import type { MaquinaFicha } from '@/lib/tipos';
import { formatarDataHora } from '@/lib/utils';

/** The agent's state on the machine record (team only). */
export function useAgente(maquinaId: string, habilitado: boolean) {
  return useQuery({
    queryKey: ['agente', maquinaId],
    queryFn: () => api<AgenteDaMaquina>(`/api/maquinas/${maquinaId}/agente`),
    enabled: habilitado,
    // Online/offline changes with the clock: look again from time to time while the page is open.
    refetchInterval: 60_000,
  });
}

/**
 * Banner of the machine record: the typed serial and the one the agent collected differ. The agent never replaces a
 * typed serial; the team says which is right: keep the typed one (confirmed, the banner goes away) or use the
 * collected one (a normal edit of the serial, which needs the permission to register machines).
 */
export function AvisoSerialDivergente({
  m,
  divergencia,
}: {
  m: Pick<MaquinaFicha, 'id'>;
  divergencia: { digitado: string; coletado: string };
}) {
  const { data: eu } = useSessao();
  const podeManter = eu ? tem(eu, 'editar_maquinas') : false;
  const podeUsarColetado = eu ? tem(eu, 'cadastrar_maquinas') : false;
  const atualizar = [
    ['agente', m.id],
    ['historico', m.id],
    ['maquina', m.id],
    ['seriais-divergentes'],
  ];
  const manter = useEnvio(
    () => api(`/api/maquinas/${m.id}/agente/serial-confirmar`, { metodo: 'POST', corpo: {} }),
    atualizar,
  );
  const usar = useEnvio(
    () =>
      api(`/api/maquinas/${m.id}`, { metodo: 'PATCH', corpo: { serial: divergencia.coletado } }),
    atualizar,
  );
  const erro = manter.erroGeral ?? usar.erroGeral;
  return (
    <Alerta tipo="aviso">
      <p className="font-medium">
        O serial digitado é diferente do que o agente leu nesta máquina.
      </p>
      <dl className="mt-1 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-xs">Digitado</dt>
          <dd className="font-mono break-all">{divergencia.digitado}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs">Coletado pelo agente</dt>
          <dd className="font-mono break-all">{divergencia.coletado}</dd>
        </div>
      </dl>
      <p className="mt-1 text-xs">
        O agente nunca troca o serial digitado. Confira na etiqueta do equipamento e diga qual está
        certo.
      </p>
      {erro && <p className="mt-1">{mensagemDeErro(erro)}</p>}
      {(podeManter || podeUsarColetado) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {podeManter && (
            <Button
              variante="secundario"
              carregando={manter.isPending}
              onClick={() => manter.mutate(undefined)}
            >
              Manter o digitado
            </Button>
          )}
          {podeUsarColetado && (
            <Button
              variante="secundario"
              carregando={usar.isPending}
              onClick={() => usar.mutate(undefined)}
            >
              Usar o coletado
            </Button>
          )}
        </div>
      )}
    </Alerta>
  );
}

/** Where a value of the record came from: the agent or someone typing it. */
export function Origem({ campo, m }: { campo: string; m: Pick<MaquinaFicha, 'camposColetados'> }) {
  const coletado = m.camposColetados.includes(campo);
  return (
    <span className="ml-2 font-sans text-xs font-normal text-muted-foreground">
      {coletado ? 'Coletado pelo agente' : 'Digitado'}
    </span>
  );
}

function Linha({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="break-words">{children ?? '—'}</dd>
    </div>
  );
}

export function AbaAgente({ m }: { m: MaquinaFicha }) {
  const { data: eu } = useSessao();
  const podeInstalar = eu ? tem(eu, 'editar_maquinas') : false;
  const q = useAgente(m.id, true);
  const [revogar, setRevogar] = useState(false);
  const [verInventario, setVerInventario] = useState(false);
  const atualizar = [
    ['agente', m.id],
    ['historico', m.id],
    ['maquina', m.id],
  ];

  const gerar = useEnvio(
    () =>
      api<CodigoInstalacaoGerado>(`/api/maquinas/${m.id}/agente/codigo`, {
        metodo: 'POST',
        corpo: {},
      }),
    atualizar,
  );
  const cancelar = useEnvio(
    () => api(`/api/maquinas/${m.id}/agente/codigo`, { metodo: 'DELETE' }),
    atualizar,
  );
  const revogarAgente = useEnvio(
    () => api(`/api/maquinas/${m.id}/agente/revogar`, { metodo: 'POST', corpo: {} }),
    atualizar,
    () => setRevogar(false),
  );

  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const a = q.data;
  const comAgente = a.estado !== 'sem_agente';

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Linha rotulo="Situação">
          <strong>{ROTULO_ESTADO_AGENTE[a.estado]}</strong>
        </Linha>
        <Linha rotulo="Versão do agente">{a.versao}</Linha>
        <Linha rotulo="Instalado em">
          {a.registradoEm ? formatarDataHora(a.registradoEm) : null}
        </Linha>
        <Linha rotulo="Último contato">
          {a.ultimoContatoEm ? formatarDataHora(a.ultimoContatoEm) : null}
        </Linha>
      </dl>

      {a.serialConfirmado && (
        <p className="text-xs text-muted-foreground">
          Serial digitado confirmado{a.serialConfirmado.por ? ` por ${a.serialConfirmado.por}` : ''}{' '}
          em {formatarDataHora(a.serialConfirmado.em)}.
        </p>
      )}

      {a.codigoAberto && (
        <Alerta tipo="info">
          Há um código de instalação aberto, que vale até{' '}
          {formatarDataHora(a.codigoAberto.expiraEm)}. Por segurança ele não é mostrado de novo: se
          o perdeu, gere outro.
        </Alerta>
      )}
      {(gerar.erroGeral || cancelar.erroGeral) && (
        <Alerta tipo="erro">{mensagemDeErro(gerar.erroGeral ?? cancelar.erroGeral)}</Alerta>
      )}

      {podeInstalar && m.ativo && (
        <div className="flex flex-wrap gap-2">
          <Button carregando={gerar.isPending} onClick={() => gerar.mutate(undefined)}>
            Gerar código de instalação
          </Button>
          {a.codigoAberto && (
            <Button
              variante="secundario"
              carregando={cancelar.isPending}
              onClick={() => cancelar.mutate(undefined)}
            >
              Cancelar código
            </Button>
          )}
          {comAgente && (
            <Button variante="destrutivo" onClick={() => setRevogar(true)}>
              Revogar agente
            </Button>
          )}
        </div>
      )}
      {podeInstalar && !m.ativo && (
        <Alerta tipo="info">Reative a máquina para gerar um código de instalação.</Alerta>
      )}

      {comAgente && (
        <section aria-labelledby="inventario-titulo" className="flex flex-col gap-3">
          <h2 id="inventario-titulo" className="text-base font-semibold">
            Inventário coletado
          </h2>
          {verInventario ? (
            <Inventario m={m} />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button variante="secundario" onClick={() => setVerInventario(true)}>
                Ver inventário
              </Button>
              <span className="text-xs text-muted-foreground">
                Dado sensível: a consulta fica registrada.
              </span>
            </div>
          )}
        </section>
      )}

      <DiagnosticoDaMaquina maquinaId={m.id} />

      <Dialogo
        aberto={gerar.data !== undefined}
        aoFechar={() => gerar.reset()}
        titulo="Código de instalação"
      >
        {gerar.data && (
          <div className="flex flex-col gap-4">
            <p>
              <Copiar valor={gerar.data.codigo} rotulo="Copiar código de instalação" mono grande />
            </p>
            <Alerta tipo="info">
              O código aparece só agora. Copie ou anote antes de fechar. Vale{' '}
              {HORAS_VALIDADE_CODIGO} horas (até {formatarDataHora(gerar.data.expiraEm)}) e funciona
              uma única vez. Se vencer sem uso, gere outro.
            </Alerta>
            <div className="flex justify-end">
              <Button onClick={() => gerar.reset()}>Fechar</Button>
            </div>
          </div>
        )}
      </Dialogo>

      <Dialogo aberto={revogar} aoFechar={() => setRevogar(false)} titulo="Revogar agente?">
        <p className="mb-4">
          O agente desta máquina para de enviar dados na hora e a máquina volta a ficar sem agente.
          Para voltar a coletar, será preciso gerar um código novo e instalar de novo.
        </p>
        {revogarAgente.error && (
          <Alerta tipo="erro" className="mb-4">
            {mensagemDeErro(revogarAgente.error)}
          </Alerta>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variante="secundario" onClick={() => setRevogar(false)}>
            Cancelar
          </Button>
          <Button
            variante="destrutivo"
            carregando={revogarAgente.isPending}
            onClick={() => revogarAgente.mutate(undefined)}
          >
            Revogar agente
          </Button>
        </div>
      </Dialogo>
    </div>
  );
}

/** Reads the latest inventory only when asked: each read is audited (machine only, no content). */
function Inventario({ m }: { m: MaquinaFicha }) {
  const maquinaId = m.id;
  const { permissao, online } = usePodeMexer(m);
  const [aviso, setAviso] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['inventario', maquinaId],
    queryFn: () =>
      api<{ inventario: InventarioDaMaquina | null }>(`/api/maquinas/${maquinaId}/inventario`),
    // A new read means a new audit record: do not repeat it every time the window gets focus.
    refetchOnWindowFocus: false,
    staleTime: 5 * 60_000,
  });
  const [filtro, setFiltro] = useState('');
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const inv = q.data.inventario;
  if (!inv) return <p className="text-muted-foreground">O agente ainda não enviou o inventário.</p>;
  const d = inv.dados;
  const texto = filtro.trim().toLowerCase();
  const programas = d.software.filter((s) => s.nome.toLowerCase().includes(texto));
  const servicos = d.servicos.filter((s) => s.nome.toLowerCase().includes(texto));

  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs text-muted-foreground">
        Coletado em {formatarDataHora(inv.coletadoEm)} · recebido em{' '}
        {formatarDataHora(inv.recebidoEm)}
      </p>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Linha rotulo="Nome na rede">{d.maquina.nome}</Linha>
        <Linha rotulo="Fabricante">{d.maquina.fabricante}</Linha>
        <Linha rotulo="Modelo">{d.maquina.modelo}</Linha>
        <Linha rotulo="Número de série">{d.maquina.numeroSerie}</Linha>
        <Linha rotulo="Sistema">
          {[d.sistema.nome, d.sistema.versao, d.sistema.build && `build ${d.sistema.build}`]
            .filter(Boolean)
            .join(' · ')}
        </Linha>
        <Linha rotulo="Processador">
          {d.hardware.processador.modelo}
          {d.hardware.processador.nucleos ? ` (${d.hardware.processador.nucleos} núcleos)` : ''}
        </Linha>
        <Linha rotulo="Memória">{formatarBytes(d.hardware.memoriaTotalBytes)}</Linha>
        <Linha rotulo="Endereço físico (MAC) da placa principal">{d.rede.macPrincipal}</Linha>
        <Linha rotulo="IPs internos">{d.rede.ipv4.join(', ') || null}</Linha>
        <Linha rotulo="Versão do agente">{d.agente.versao}</Linha>
      </dl>

      <section aria-labelledby="discos-titulo">
        <h3 id="discos-titulo" className="mb-1 text-sm font-semibold">
          HD/SSD
        </h3>
        {d.hardware.discos.length === 0 && (
          <p className="text-muted-foreground">Nenhum HD/SSD informado.</p>
        )}
        <ul className="flex flex-col divide-y divide-border">
          {d.hardware.discos.map((x, i) => (
            <li key={`${x.nome}-${i}`} className="py-2 break-words">
              <span className="font-medium">{x.nome}</span> · {x.tipo.toUpperCase()} ·{' '}
              {formatarBytes(x.tamanhoBytes)}
              {x.livreBytes !== null ? `, livre ${formatarBytes(x.livreBytes)}` : ''}
              {x.numeroSerie ? ` · série ${x.numeroSerie}` : ''}
            </li>
          ))}
        </ul>
      </section>

      <div className="flex flex-col gap-1">
        <label htmlFor="filtro-inventario" className="text-sm font-medium">
          Filtrar programas e serviços
        </label>
        <input
          id="filtro-inventario"
          type="search"
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
          className="min-h-11 rounded-control border border-border bg-background px-3 sm:min-h-9"
        />
      </div>

      {aviso && <Alerta tipo="sucesso">{aviso}</Alerta>}
      {permissao && !online && (
        <p className="text-xs text-muted-foreground">
          Os botões de parar, iniciar, reiniciar e desinstalar só funcionam com a máquina online.
        </p>
      )}

      <section aria-labelledby="programas-titulo">
        <h3 id="programas-titulo" className="mb-1 text-sm font-semibold">
          Programas instalados ({programas.length} de {d.software.length})
        </h3>
        <ul className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto">
          {programas.map((s, i) => (
            <li key={`${s.nome}-${i}`} className="py-1.5 break-words">
              {s.nome}
              <span className="text-muted-foreground">
                {[s.versao, s.editor].filter(Boolean).length
                  ? ` · ${[s.versao, s.editor].filter(Boolean).join(' · ')}`
                  : ''}
              </span>
              {permissao && <BotaoDesinstalar m={m} nome={s.nome} aoPedir={setAviso} />}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="servicos-titulo">
        <h3 id="servicos-titulo" className="mb-1 text-sm font-semibold">
          Serviços ({servicos.length} de {d.servicos.length})
        </h3>
        <ul className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto">
          {servicos.map((s, i) => (
            <li key={`${s.nome}-${i}`} className="py-1.5 break-words">
              {s.nome} <span className="text-muted-foreground">· {s.estado}</span>
              {permissao && (
                <BotoesDoServico m={m} nome={s.nome} estado={s.estado} aoPedir={setAviso} />
              )}
            </li>
          ))}
        </ul>
      </section>
      <p className="text-xs text-muted-foreground">
        O ID do AnyDesk coletado não aparece aqui: use "Mostrar ID" em Dados técnicos, que registra
        a consulta.
      </p>
    </div>
  );
}
