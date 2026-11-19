import { GARANTIA_ALERTA_DIAS, ROTULO_EVENTO_MAQUINA, diasParaFimDaGarantia } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Pencil } from 'lucide-react';
import { Children, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { FormMaquina } from '@/components/formularios/maquina';
import { Abas } from '@/components/ui/abas';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Copiar } from '@/components/ui/copiar';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import type { ChamadoFila, EventoMaquina, MaquinaFicha } from '@/lib/tipos';
import { formatarData, formatarDataHora } from '@/lib/utils';
import { numeroExibido } from '@glpi/shared';
import { BadgeStatus, Urgencia } from '@/components/chamados/marcadores';
import { NovoChamado } from '@/components/chamados/novo-chamado';
import { AcoesDeAprovacao } from '@/components/implantacao/aprovacao';
import { AbaUpgrade } from '@/components/upgrade/upgrade-da-maquina';
import { AbaAgente, AvisoSerialDivergente, Origem, useAgente } from '@/components/maquinas/agente';
import { PortalDoComputador } from '@/components/maquinas/portal-pc';
import { QuemUsa } from '@/components/maquinas/quem-usa';
import { QrDaMaquinaTela } from '@/components/maquinas/qr';
import { AcoesRemotas } from '@/components/maquinas/acoes-remotas';
import { AbaAjustes } from '@/components/maquinas/ajustes';
import { EstadoDaMaquina } from '@/components/maquinas/estado';
import { Especificacoes, Grupo } from '@/components/maquinas/especificacoes';
import { NotaDaMaquinaBloco } from '@/components/maquinas/nota';

/** Shows the AnyDesk ID only when asked: each reveal is audited (field and machine only). */
function RevelarAnydesk({ maquinaId }: { maquinaId: string }) {
  const revelar = useEnvio(
    () =>
      api<{ anydeskId: string }>(`/api/maquinas/${maquinaId}/anydesk`, {
        metodo: 'POST',
        corpo: {},
      }),
    [],
  );
  if (revelar.data) return <Copiar valor={revelar.data.anydeskId} rotulo="Copiar ID do AnyDesk" />;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        variante="secundario"
        tamanho="pequeno"
        carregando={revelar.isPending}
        onClick={() => revelar.mutate(undefined)}
      >
        Mostrar ID
      </Button>
      <span className="text-xs text-muted-foreground">
        Dado sensível: a consulta fica registrada.
      </span>
      {revelar.error && (
        <span className="text-xs text-destructive">{mensagemDeErro(revelar.error)}</span>
      )}
    </span>
  );
}

/** Tickets of this machine. Remote connection happens only inside a ticket (stage 3 rule). */
function ChamadosDaMaquina({ m }: { m: MaquinaFicha }) {
  const { data: eu } = useSessao();
  const [novo, setNovo] = useState(false);
  const q = useQuery({
    queryKey: ['chamados', 'maquina', m.id],
    queryFn: () => api<ChamadoFila[]>(`/api/chamados?maquinaId=${m.id}&encerrados=1`),
  });
  const abertos = q.data?.filter((c) => c.status !== 'resolvido' && c.status !== 'fechado') ?? [];
  return (
    <div className="flex flex-col gap-3">
      {eu && tem(eu, 'abrir_chamados') && eu.tipo === 'equipe' && (
        <div className="flex flex-wrap items-center gap-2">
          <Button tamanho="pequeno" onClick={() => setNovo(true)}>
            Abrir chamado
          </Button>
          {abertos.length === 0 && tem(eu, 'conectar_remoto') && (
            <span className="text-xs text-muted-foreground">
              Para conectar remotamente, abra um chamado: toda conexão fica registrada nele.
            </span>
          )}
        </div>
      )}
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.length === 0 && <Vazio titulo="Nenhum chamado ainda" />}
      {q.data && q.data.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {q.data.map((c) => (
            <li key={c.id}>
              <Link
                to={`/chamados/${c.id}`}
                className="flex flex-col gap-1 py-2 no-underline hover:bg-surface"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-muted-foreground">
                    {numeroExibido(c.codigoCliente, c.numero)}
                  </span>
                  <BadgeStatus status={c.status} />
                  <Urgencia urgencia={c.urgenciaConfirmada ?? c.urgenciaDeclarada} />
                </span>
                <span className="truncate font-medium">{c.titulo}</span>
                <span className="text-xs text-muted-foreground tabular">
                  Aberto em {formatarDataHora(c.abertoEm)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Dialogo aberto={novo} aoFechar={() => setNovo(false)} titulo="Abrir chamado">
        <NovoChamado clienteId={m.clienteId} maquinaId={m.id} aoConcluir={() => setNovo(false)} />
      </Dialogo>
    </div>
  );
}

export function Maquina() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['maquina', id],
    queryFn: () => api<MaquinaFicha>(`/api/maquinas/${id}`),
  });
  return (
    <>
      {q.data && (
        <Link
          to={`/clientes/${q.data.cliente.id}`}
          className="mb-4 inline-flex items-center gap-1 no-underline hover:underline"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {q.data.cliente.nome}
        </Link>
      )}
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && <Ficha m={q.data} />}
    </>
  );
}

function Dado({ rotulo, children, mono }: { rotulo: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className={mono ? 'font-mono break-all' : 'break-words'}>
        {Children.toArray(children).length === 0 ? '—' : children}
      </dd>
    </div>
  );
}

function Ficha({ m }: { m: MaquinaFicha }) {
  const { data: eu } = useSessao();
  const [aba, setAba] = useState('resumo');
  const [editar, setEditar] = useState(false);
  const podeEditar = eu ? tem(eu, 'editar_maquinas', 'cadastrar_maquinas') : false;
  const completo = eu ? tem(eu, 'cadastrar_maquinas') : false;
  const equipe = eu?.tipo === 'equipe';
  const agente = useAgente(m.id, equipe);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold break-words">
            {m.nome}
            {!m.ativo && (
              <span className="ml-2 rounded-control bg-surface px-1.5 py-0.5 align-middle text-xs font-normal text-muted-foreground">
                Desativada
              </span>
            )}
          </h1>
          <p className="text-muted-foreground">
            {m.cliente.nome} · {m.unidade.nome}
            {m.setor?.nome ? ` · ${m.setor.nome}` : ''}
          </p>
          <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
            <Dado rotulo="Agente">
              <EstadoDaMaquina
                statusAgente={m.statusAgente}
                ultimoContatoEm={m.ultimoContatoEm}
                aguardandoAprovacao={m.pendenteAprovacao && m.ativo}
              />
            </Dado>
            <Dado rotulo="Usuário atual">{m.usuarioAtual}</Dado>
          </dl>
        </div>
        {/* No remote connection in stage 2: it arrives in stage 3 with session logging. */}
        <div className="flex flex-wrap gap-2">
          {podeEditar && (
            <Button variante="secundario" onClick={() => setEditar(true)}>
              <Pencil className="size-4" aria-hidden />
              Editar
            </Button>
          )}
          {completo && <AlternarAtivo m={m} />}
        </div>
      </header>

      {equipe && m.pendenteAprovacao && (
        <Alerta tipo="aviso">
          <p className="font-medium">
            {m.ativo
              ? 'Esta máquina se cadastrou sozinha pelo instalador e aguarda a sua aprovação.'
              : 'Esta máquina foi recusada. Ela continua guardada, mas fica desativada e escondida do cliente.'}
          </p>
          <p className="mt-1 text-xs">
            O cliente só vê a máquina depois de aprovada. Confira se o nome e a unidade fazem
            sentido.
          </p>
          {m.ativo && completo && (
            <div className="mt-2">
              <AcoesDeAprovacao maquinaId={m.id} clienteId={m.clienteId} nome={m.nome} />
            </div>
          )}
        </Alerta>
      )}

      {equipe && m.agenteLegado && (
        <Alerta tipo="info">
          <p className="font-medium">
            Agente legado: só inventário. Ações remotas e saúde não existem nesta máquina.
          </p>
          <p className="mt-1 text-xs">
            Ela usa o agente para Windows antigos (Windows 7 e Server 2008 R2). Para atender, use o
            AnyDesk.
          </p>
        </Alerta>
      )}

      {agente.data?.serialDivergente && (
        <AvisoSerialDivergente m={m} divergencia={agente.data.serialDivergente} />
      )}

      <Abas
        rotulo="Ficha da máquina"
        ativa={aba}
        aoMudar={setAba}
        abas={[
          { id: 'resumo', rotulo: 'Visão geral', conteudo: <VisaoGeral m={m} equipe={equipe} /> },
          {
            id: 'chamados',
            rotulo: 'Chamados',
            conteudo: <ChamadosDaMaquina m={m} />,
          },
          ...(equipe
            ? [
                { id: 'agente', rotulo: 'Agente', conteudo: <AbaAgente m={m} /> },
                { id: 'upgrade', rotulo: 'Upgrade', conteudo: <AbaUpgrade m={m} /> },
                { id: 'ajustes', rotulo: 'Ajustes', conteudo: <AbaAjustes m={m} /> },
                {
                  id: 'acoes',
                  rotulo: 'Ações',
                  conteudo: m.agenteLegado ? (
                    <Alerta tipo="info">
                      Esta máquina usa o agente legado, que só faz inventário. Ações remotas não
                      existem nela.
                    </Alerta>
                  ) : (
                    <AcoesRemotas m={m} />
                  ),
                },
                { id: 'historico', rotulo: 'Histórico', conteudo: <Historico id={m.id} /> },
              ]
            : []),
        ]}
      />

      <Dialogo aberto={editar} aoFechar={() => setEditar(false)} titulo="Editar máquina">
        <FormMaquina
          clienteId={m.clienteId}
          maquina={m}
          completo={completo}
          aoConcluir={() => setEditar(false)}
        />
      </Dialogo>
    </div>
  );
}

/** One page for the machine: who it belongs to, how it is doing, how it is registered and what it is made of. */
function VisaoGeral({ m, equipe }: { m: MaquinaFicha; equipe: boolean }) {
  const dias = diasParaFimDaGarantia(m.garantiaAte);
  return (
    <div className="flex flex-col gap-4">
      {dias !== null && dias < 0 && (
        <Alerta tipo="erro">Garantia vencida em {formatarData(m.garantiaAte)}.</Alerta>
      )}
      {dias !== null && dias >= 0 && dias <= GARANTIA_ALERTA_DIAS && (
        <Alerta tipo="info">
          A garantia vence em {dias === 0 ? 'hoje' : `${dias} ${dias === 1 ? 'dia' : 'dias'}`} (
          {formatarData(m.garantiaAte)}).
        </Alerta>
      )}
      <Grupo titulo="Identificação">
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Dado rotulo="Cliente">
            <Link to={`/clientes/${m.cliente.id}`}>{m.cliente.nome}</Link>
          </Dado>
          <Dado rotulo="Unidade">{m.unidade.nome}</Dado>
          <Dado rotulo="Setor">{m.setor?.nome}</Dado>
          <Dado rotulo="Usuário atual">
            {m.usuarioAtual}
            {m.usuarioAtual && <Origem campo="usuario_atual" m={m} />}
          </Dado>
          <Dado rotulo="Tags">{m.tags.length ? m.tags.join(', ') : null}</Dado>
          <Dado rotulo="Garantia até">{m.garantiaAte ? formatarData(m.garantiaAte) : null}</Dado>
        </dl>
      </Grupo>
      <Grupo titulo="Situação e rede">
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Dado rotulo="Sistema operacional">
            {m.sistemaOperacional}
            {m.sistemaOperacional && <Origem campo="sistema_operacional" m={m} />}
          </Dado>
          <Dado rotulo="IP interno" mono>
            {m.ipInterno}
            {m.ipInterno && <Origem campo="ip_interno" m={m} />}
          </Dado>
          <Dado rotulo="Último contato do agente">
            {m.ultimoContatoEm ? formatarDataHora(m.ultimoContatoEm) : 'Sem agente'}
          </Dado>
        </dl>
      </Grupo>
      <Grupo titulo="Cadastro e acesso">
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Dado rotulo="Serial" mono>
            {m.serial}
            {m.serial && <Origem campo="serial" m={m} />}
          </Dado>
          <Dado rotulo="Patrimônio" mono>
            {m.patrimonio}
          </Dado>
          <Dado rotulo="Nota fiscal" mono>
            {m.notaFiscal}
          </Dado>
          {equipe && (
            <Dado rotulo="ID do AnyDesk" mono>
              {m.temAnydesk ? <RevelarAnydesk maquinaId={m.id} /> : null}
              {m.temAnydesk && <Origem campo="anydesk_id" m={m} />}
            </Dado>
          )}
        </dl>
      </Grupo>
      {/* Who uses the computer: team only (the names are never sent to the portal, only "this one is yours"). */}
      {equipe && (
        <Grupo titulo="Quem usa este computador">
          <QuemUsa maquinaId={m.id} titulo={false} />
        </Grupo>
      )}
      {equipe && (
        <Grupo titulo="Portal do computador">
          <PortalDoComputador maquinaId={m.id} />
        </Grupo>
      )}
      {equipe && (
        <Grupo titulo="QR code da máquina">
          <QrDaMaquinaTela maquinaId={m.id} />
        </Grupo>
      )}
      {/* The specifications come from the agent's inventory: team only (the route is not open to customers). */}
      {equipe && <NotaDaMaquinaBloco maquinaId={m.id} clienteId={m.clienteId} />}
      {equipe && <Especificacoes maquinaId={m.id} />}
    </div>
  );
}

const MOTIVO_REVOGACAO: Record<string, string> = {
  equipe: 'Revogado pela equipe.',
  clone: 'O mesmo agente apareceu em outra máquina (provável cópia do HD/SSD). Foi revogado.',
  substituido: 'Substituído por uma instalação nova.',
};

const ROTULO_HARDWARE: Record<string, string> = {
  fabricante: 'fabricante',
  modelo: 'modelo',
  numero_serie: 'número de série',
  processador: 'processador',
  memoria_total_bytes: 'memória',
  discos: 'HD/SSD',
};

/** One line that explains the agent's events; null for the others. */
function detalheDoEvento(e: EventoMaquina): string | null {
  if (e.tipo === 'instalacao_agente') return `Versão ${String(e.dadosNovos?.versao ?? '?')}.`;
  if (e.tipo === 'revogacao_agente') return MOTIVO_REVOGACAO[String(e.dadosNovos?.motivo)] ?? null;
  if (e.tipo === 'serial_divergente') {
    return `Digitado: ${String(e.dadosNovos?.serial_digitado ?? '?')}. Coletado pelo agente: ${String(e.dadosNovos?.serial_coletado ?? '?')}. Nada foi trocado.`;
  }
  if (e.tipo === 'troca_hardware') {
    const antes = e.dadosAnteriores ?? {};
    const depois = e.dadosNovos ?? {};
    const mudou = Object.keys(ROTULO_HARDWARE).filter(
      (k) => JSON.stringify(antes[k]) !== JSON.stringify(depois[k]),
    );
    return mudou.length ? `Mudou: ${mudou.map((k) => ROTULO_HARDWARE[k]).join(', ')}.` : null;
  }
  return null;
}

const CAMPO_DO_EVENTO: Partial<Record<EventoMaquina['tipo'], string>> = {
  troca_usuario: 'usuario_atual',
  troca_anydesk: 'anydesk_id',
  troca_sistema: 'sistema_operacional',
  troca_ip: 'ip_interno',
};

function Historico({ id }: { id: string }) {
  const q = useQuery({
    queryKey: ['historico', id],
    queryFn: () => api<EventoMaquina[]>(`/api/maquinas/${id}/historico`),
  });
  if (q.isPending) return <Carregando />;
  if (q.isError)
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  if (q.data.length === 0) return <Vazio titulo="Sem histórico" />;
  return (
    <ol className="flex flex-col divide-y divide-border">
      {q.data.map((e) => {
        const campo = CAMPO_DO_EVENTO[e.tipo];
        const antes = campo ? (e.dadosAnteriores?.[campo] as string | null | undefined) : undefined;
        const depois = campo ? (e.dadosNovos?.[campo] as string | null | undefined) : undefined;
        const detalhe = detalheDoEvento(e);
        return (
          <li key={e.id} className="flex flex-col gap-0.5 py-3">
            <span className="font-medium">{ROTULO_EVENTO_MAQUINA[e.tipo]}</span>
            {campo && (
              <span className="break-words">
                <span className="text-muted-foreground">{antes ?? '(vazio)'}</span> →{' '}
                {depois ?? '(vazio)'}
              </span>
            )}
            {detalhe && <span className="break-words">{detalhe}</span>}
            <span className="text-xs text-muted-foreground tabular">
              {formatarDataHora(e.ocorridoEm)} · {e.autor ?? 'Sistema'}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function AlternarAtivo({ m }: { m: MaquinaFicha }) {
  const [confirmar, setConfirmar] = useState(false);
  const envio = useEnvio(
    () =>
      api(`/api/maquinas/${m.id}/${m.ativo ? 'desativar' : 'reativar'}`, {
        metodo: 'POST',
        corpo: {},
      }),
    [['maquina', m.id], ['historico', m.id], ['cliente', m.clienteId], ['maquinas'], ['busca']],
    () => setConfirmar(false),
  );
  return (
    <>
      <Button variante={m.ativo ? 'destrutivo' : 'secundario'} onClick={() => setConfirmar(true)}>
        {m.ativo ? 'Desativar' : 'Reativar'}
      </Button>
      <Dialogo
        aberto={confirmar}
        aoFechar={() => setConfirmar(false)}
        titulo={m.ativo ? 'Desativar máquina?' : 'Reativar máquina?'}
      >
        <p className="mb-4">
          {m.ativo
            ? 'A máquina sai das listas e da busca. O histórico continua guardado e ela pode ser reativada.'
            : 'A máquina volta para as listas e para a busca.'}
        </p>
        {envio.error && (
          <Alerta tipo="erro" className="mb-4">
            {mensagemDeErro(envio.error)}
          </Alerta>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variante="secundario" onClick={() => setConfirmar(false)}>
            Cancelar
          </Button>
          <Button
            variante={m.ativo ? 'destrutivo' : 'primario'}
            carregando={envio.isPending}
            onClick={() => envio.mutate(undefined)}
          >
            {m.ativo ? 'Desativar' : 'Reativar'}
          </Button>
        </div>
      </Dialogo>
    </>
  );
}
