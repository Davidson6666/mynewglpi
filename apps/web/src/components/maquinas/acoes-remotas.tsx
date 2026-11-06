import {
  ACOES_QUE_AVISAM,
  ACOES_REMOTAS,
  EXPLICACAO_ACAO_REMOTA,
  NOME_COMPUTADOR_REGEX,
  PRAZO_REINICIAR_PADRAO_SEGUNDOS,
  ROTULO_ACAO_REMOTA,
  ROTULO_CODIGO_PAPEL,
  ROTULO_ESTADO_ACAO,
  ehAcaoComAlvo,
  estadoDoAgente,
  type AcaoRemota,
  type AcaoRemotaDaMaquina,
  type CodigoPapel,
  type EstadoAcaoRemota,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo, Selecao } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import type { MaquinaFicha } from '@/lib/tipos';
import { cn, formatarDataHora } from '@/lib/utils';
import { ArquivosNfo } from '@/components/maquinas/arquivos-nfo';
import { TrocarPapel } from '@/components/maquinas/trocar-papel';
import { formatarBytes } from '@/components/maquinas/especificacoes';

const PRAZOS = [
  { segundos: 0, texto: 'Agora, sem aviso' },
  { segundos: 60, texto: '1 minuto' },
  { segundos: 120, texto: '2 minutos' },
  { segundos: 300, texto: '5 minutos' },
  { segundos: 600, texto: '10 minutos' },
  { segundos: 900, texto: '15 minutos' },
  { segundos: 1800, texto: '30 minutos' },
];

const ESTILO_ESTADO: Record<EstadoAcaoRemota, string> = {
  aguardando: 'bg-[var(--status-aberto-bg)] text-[var(--status-aberto-fg)]',
  em_execucao: 'bg-[var(--status-atendimento-bg)] text-[var(--status-atendimento-fg)]',
  concluida: 'bg-[var(--status-resolvido-bg)] text-[var(--status-resolvido-fg)]',
  falhou: 'bg-[var(--status-atrasado-bg)] text-[var(--status-atrasado-fg)]',
  recusada: 'bg-[var(--status-atrasado-bg)] text-[var(--status-atrasado-fg)]',
  expirada: 'bg-[var(--status-fechado-bg)] text-[var(--status-fechado-fg)]',
  sem_resposta: 'bg-[var(--status-aguardando-bg)] text-[var(--status-aguardando-fg)]',
};

const TEXTO_DO_CODIGO: Record<string, string> = {
  protegido: 'Este serviço ou programa é protegido e não pode ser mexido.',
  servico_nao_existe: 'O serviço não existe mais nesta máquina.',
  ja_estava: 'Já estava nesse estado, nada foi mudado.',
  tem_dependentes: 'Há serviços que dependem deste e estão rodando: pare-os primeiro.',
  servico: 'O Windows não deixou mudar o serviço.',
  nao_encontrado: 'O programa não foi encontrado na máquina.',
  ambiguo: 'Há mais de um programa com esse nome e não dá para saber qual.',
  sem_silenciosa: 'Este programa não tem desinstalação sem tela: desinstale na máquina.',
  desinstalacao_sem_resposta: 'O desinstalador não terminou a tempo e foi encerrado.',
  desinstalacao: 'O desinstalador terminou com erro.',
  desinstalado: 'Programa desinstalado.',
  reinicio_pendente: 'Concluído. Reinicie o computador para valer.',
  sem_informacao: 'O computador não informa a temperatura do processador.',
  temperatura: 'Não foi possível ler a temperatura.',
  limpeza: 'A limpeza não conseguiu rodar.',
  reparo: 'O reparo não terminou (ou não conseguiu rodar).',
  rede: 'A redefinição da rede não deu certo.',
  busca: 'O Windows não aceitou o pedido de busca.',
};

/** What an action did, in plain words (the numbers and the short code the agent reported). */
function resumoDoResultado(a: AcaoRemotaDaMaquina): string | null {
  const n = a.numeros;
  const codigo = a.codigoResultado ?? '';
  if (a.acao === 'medir_temperatura' && codigo === 'temperatura' && n?.hresult !== undefined) {
    return `Não foi possível ler a temperatura (código do Windows 0x${n.hresult.toString(16).toUpperCase()}).`;
  }
  if (a.acao === 'correcao_rapida' && n && a.estado === 'concluida') {
    return `${n.arquivos ?? 0} arquivos removidos (${formatarBytes(n.bytes ?? 0)})`;
  }
  if (a.acao === 'correcao_profunda' && n && a.estado === 'concluida') {
    const limpeza = `${n.arquivos ?? 0} arquivos removidos (${formatarBytes(n.bytes ?? 0)})`;
    return codigo === 'com_avisos'
      ? `${limpeza}. O reparo terminou com avisos (códigos DISM ${n.dism ?? '?'}, SFC ${n.sfc ?? '?'}, CHKDSK ${n.chkdsk ?? '?'}): confira na máquina.`
      : `${limpeza}. Windows verificado sem problemas.`;
  }
  if (a.acao === 'windows_update_buscar' && a.estado === 'concluida' && n) {
    const reinicio = n.reinicioPendente === 1 ? ' O Windows está esperando um reinício.' : '';
    if (!n.pendentes) return `O Windows está em dia: nenhuma atualização pendente.${reinicio}`;
    const partes = [
      n.criticas ? `${n.criticas} crítica(s)` : null,
      n.importantes ? `${n.importantes} importante(s)` : null,
      n.drivers ? `${n.drivers} de driver` : null,
    ].filter(Boolean);
    return `${n.pendentes} atualização(ões) pendente(s)${partes.length ? ` (${partes.join(', ')})` : ''}, ${n.baixadas ?? 0} já baixada(s).${reinicio}`;
  }
  if (a.acao === 'windows_update_buscar' && codigo === 'busca' && n?.hresult !== undefined) {
    return `A busca não funcionou (código do Windows 0x${n.hresult.toString(16).toUpperCase()}). Verifique se a máquina tem internet e se o serviço Windows Update está ativo.`;
  }
  if (a.acao === 'medir_temperatura' && a.estado === 'concluida') {
    return n?.temperaturaC !== undefined
      ? `Processador a ${n.temperaturaC} °C`
      : (TEXTO_DO_CODIGO.sem_informacao ?? null);
  }
  if (a.acao === 'rede_redefinir' && a.estado === 'concluida') {
    return 'Rede redefinida. Reinicie o computador para valer.';
  }
  if (
    (ehAcaoComAlvo(a.acao) ||
      [
        'correcao_rapida',
        'correcao_profunda',
        'rede_redefinir',
        'windows_update_buscar',
        'medir_temperatura',
      ].includes(a.acao)) &&
    TEXTO_DO_CODIGO[codigo] &&
    a.estado !== 'aguardando' &&
    a.estado !== 'em_execucao'
  ) {
    return TEXTO_DO_CODIGO[codigo] ?? null;
  }
  // The wallpaper (2026-11-06): the code the agent reported, in a sentence. The reading shows its lines below.
  if (
    (a.acao === 'papel_de_parede_aplicar' || a.acao === 'papel_de_parede_ler') &&
    a.estado !== 'aguardando' &&
    a.estado !== 'em_execucao' &&
    codigo !== 'lido' &&
    codigo in ROTULO_CODIGO_PAPEL
  ) {
    return ROTULO_CODIGO_PAPEL[codigo as CodigoPapel];
  }
  if (a.acao === 'renomear_computador') {
    const nome = a.nomeNovo ? ` para ${a.nomeNovo}` : '';
    if (a.codigoResultado === 'renomeado_sem_reinicio') {
      return `Nome do Windows alterado${nome}, mas não foi possível agendar o reinício. Reinicie manualmente para a mudança valer.`;
    }
    if (a.codigoResultado === 'dominio') {
      return 'A máquina faz parte de um domínio. O nome não foi alterado.';
    }
    if (a.codigoResultado === 'renomeado') {
      if (n?.prazoSegundos === 0)
        return `Nome do Windows alterado${nome}. A máquina está reiniciando agora.`;
      return n?.prazoSegundos
        ? `Nome do Windows alterado${nome}. Reinício marcado para daqui a ${Math.round(n.prazoSegundos / 60)} min.`
        : `Nome do Windows alterado${nome}. Reinicie a máquina para a mudança valer.`;
    }
  }
  if (!n || a.estado !== 'concluida') return null;
  if (a.acao === 'limpar_temporarios') {
    return `${n.arquivos ?? 0} arquivos removidos (${formatarBytes(n.bytes ?? 0)})`;
  }
  if (a.acao === 'impressora_limpar_fila') return `${n.arquivos ?? 0} documentos tirados da fila`;
  if (a.acao === 'rede_renovar_ip') return `${n.adaptadores ?? 0} placas de rede renovadas`;
  if (a.acao === 'gerar_nfo' && n.bytes)
    return `arquivo de ${formatarBytes(n.bytes)} enviado ao sistema`;
  if (a.acao === 'reiniciar' && a.codigoResultado === 'reiniciando') {
    return 'reinício imediato, sem aviso';
  }
  if (a.acao === 'reiniciar' && n.prazoSegundos) {
    return `reinício marcado para daqui a ${Math.round(n.prazoSegundos / 60)} min`;
  }
  return null;
}

/** What the person at the machine sees (or does not see) when the restart comes. */
function AvisoDoReinicio({ prazo }: { prazo: number }) {
  return prazo === 0 ? (
    <Alerta tipo="aviso">
      O computador reinicia na hora, sem aviso nenhum: os programas abertos são fechados e o
      trabalho não salvo é perdido. Use só se ninguém estiver usando a máquina.
    </Alerta>
  ) : (
    <Alerta tipo="aviso">
      Quem está no computador vê um aviso na tela com a contagem. Quando o tempo acabar, os
      programas abertos são fechados e o trabalho não salvo é perdido.
    </Alerta>
  );
}

/**
 * The remote actions of a machine (stage 5, step 8): the buttons of the fixed catalog, a confirmation that says what the action
 * does, and the history. Only people with the permission see the buttons; the server repeats every rule.
 */
export function AcoesRemotas({ m }: { m: MaquinaFicha }) {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'executar_acoes_remotas') : false;
  const [escolhida, setEscolhida] = useState<AcaoRemota | null>(null);
  const [prazo, setPrazo] = useState(PRAZO_REINICIAR_PADRAO_SEGUNDOS);
  const [nomeNovo, setNomeNovo] = useState('');
  const [reiniciarDepois, setReiniciarDepois] = useState(false);
  const [atualizarNomeSistema, setAtualizarNomeSistema] = useState(false);
  // The wallpaper has its own window (the picture and the style are chosen first).
  const [papelAberto, setPapelAberto] = useState(false);
  const q = useQuery({
    queryKey: ['acoes', m.id],
    queryFn: () => api<AcaoRemotaDaMaquina[]>(`/api/maquinas/${m.id}/acoes`),
    // While something is going on the screen follows it by itself.
    refetchInterval: (consulta) =>
      consulta.state.data?.some((a) => a.estado === 'aguardando' || a.estado === 'em_execucao')
        ? 3_000
        : 30_000,
  });
  const pedir = useEnvio(
    (acao: AcaoRemota) =>
      api<{ id: string }>(`/api/maquinas/${m.id}/acoes`, {
        corpo:
          acao === 'renomear_computador'
            ? {
                acao,
                nomeNovo,
                reiniciarDepois,
                atualizarNomeSistema,
                ...(reiniciarDepois ? { prazoSegundos: prazo } : {}),
              }
            : { acao, ...(acao === 'reiniciar' ? { prazoSegundos: prazo } : {}) },
      }),
    [
      ['acoes', m.id],
      ['historico', m.id],
      ['nfo', m.id],
    ],
    () => setEscolhida(null),
  );

  const online = estadoDoAgente(m.statusAgente, m.ultimoContatoEm) === 'online';
  const emAndamento =
    q.data?.some((a) => a.estado === 'aguardando' || a.estado === 'em_execucao') ?? false;
  const podeClicar = pode && online && !emAndamento && m.ativo && !m.pendenteAprovacao;

  return (
    <div className="flex flex-col gap-4">
      {!pode && (
        <Alerta tipo="info">
          Você pode ver o histórico, mas não tem a permissão para pedir ações. Peça ao
          administrador.
        </Alerta>
      )}
      {pode && !online && (
        <Alerta tipo="aviso">
          Esta máquina está offline (ou sem agente): as ações só funcionam com ela online.
        </Alerta>
      )}
      {pode && online && emAndamento && (
        <Alerta tipo="info">Há uma ação em andamento. Espere ela terminar para pedir outra.</Alerta>
      )}
      <p className="text-xs text-muted-foreground">
        Se aparecer que as ações estão desligadas, ligue na página do{' '}
        <Link to={`/clientes/${m.cliente.id}`}>cliente</Link>, aba Implantação.
      </p>

      {pode && (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {ACOES_REMOTAS.filter((acao) => !ehAcaoComAlvo(acao)).map((acao) => (
            <li key={acao} className="rounded-card border border-border p-3">
              <p className="font-medium">{ROTULO_ACAO_REMOTA[acao]}</p>
              <p className="mb-2 text-xs text-muted-foreground">{EXPLICACAO_ACAO_REMOTA[acao]}</p>
              <Button
                tamanho="pequeno"
                variante={ACOES_QUE_AVISAM.includes(acao) ? 'secundario' : 'primario'}
                disabled={!podeClicar}
                onClick={() => {
                  if (acao === 'papel_de_parede_aplicar') {
                    setPapelAberto(true);
                    return;
                  }
                  pedir.reset();
                  if (acao === 'renomear_computador') {
                    setNomeNovo('');
                    setReiniciarDepois(false);
                    setAtualizarNomeSistema(false);
                    setPrazo(PRAZO_REINICIAR_PADRAO_SEGUNDOS);
                  }
                  setEscolhida(acao);
                }}
              >
                {ROTULO_ACAO_REMOTA[acao]}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <section aria-labelledby="historico-acoes" className="rounded-card border border-border p-4">
        <h3 id="historico-acoes" className="mb-2 font-semibold">
          Histórico de ações
        </h3>
        {q.isPending && <Carregando />}
        {q.isError && (
          <ErroAoCarregar
            mensagem={mensagemDeErro(q.error)}
            tentarDeNovo={() => void q.refetch()}
          />
        )}
        {q.data?.length === 0 && (
          <p className="text-muted-foreground">Nenhuma ação pedida ainda.</p>
        )}
        {q.data && q.data.length > 0 && (
          <ul className="flex flex-col divide-y divide-border">
            {q.data.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="block font-medium break-words">
                    {a.alvo
                      ? `${ROTULO_ACAO_REMOTA[a.acao]} · ${a.alvo}`
                      : ROTULO_ACAO_REMOTA[a.acao]}
                  </span>
                  <span className="block text-xs text-muted-foreground break-words">
                    {[
                      a.pedidaPor && `por ${a.pedidaPor}`,
                      formatarDataHora(a.pedidaEm),
                      resumoDoResultado(a),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center rounded-control px-1.5 py-0.5 text-xs font-medium',
                    ESTILO_ESTADO[a.estado],
                  )}
                >
                  {ROTULO_ESTADO_ACAO[a.estado]}
                </span>
                {a.acao === 'papel_de_parede_ler' && a.detalhes && a.detalhes.length > 0 && (
                  <ul className="w-full list-disc pl-5 text-sm text-muted-foreground">
                    {a.detalhes.map((d, i) => (
                      <li key={`${i}-${d}`} className="break-words">
                        {d}
                      </li>
                    ))}
                  </ul>
                )}
                {a.acao !== 'papel_de_parede_ler' && a.detalhes && a.detalhes.length > 0 && (
                  <details className="w-full text-sm">
                    <summary className="cursor-pointer py-1 font-medium">
                      Ver as {a.detalhes.length} atualizações
                      {a.numeros?.pendentes && a.numeros.pendentes > a.detalhes.length
                        ? ` (de ${a.numeros.pendentes})`
                        : ''}
                    </summary>
                    <ul className="list-disc pl-5 text-muted-foreground">
                      {a.detalhes.map((d, i) => (
                        <li key={`${i}-${d}`} className="break-words">
                          {d}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <ArquivosNfo m={m} />

      {papelAberto && (
        <TrocarPapel
          maquinas={[{ id: m.id, nome: m.nome, clienteId: m.clienteId }]}
          aoFechar={() => setPapelAberto(false)}
        />
      )}

      <Dialogo
        aberto={escolhida !== null}
        aoFechar={() => setEscolhida(null)}
        titulo={escolhida ? `${ROTULO_ACAO_REMOTA[escolhida]}?` : ''}
      >
        {escolhida && (
          <div className="flex flex-col gap-4">
            <p>
              Máquina <strong className="break-words">{m.nome}</strong>.
            </p>
            <p>{EXPLICACAO_ACAO_REMOTA[escolhida]}</p>
            {escolhida === 'renomear_computador' && (
              <>
                <Campo
                  rotulo="Novo nome"
                  value={nomeNovo}
                  onChange={(e) => setNomeNovo(e.target.value)}
                  maxLength={15}
                  autoComplete="off"
                  erro={
                    nomeNovo && !NOME_COMPUTADOR_REGEX.test(nomeNovo)
                      ? 'Use de 1 a 15 letras, números ou hífen, sem espaço, sem começar nem terminar com hífen e sem ser só número.'
                      : undefined
                  }
                  ajuda="De 1 a 15 letras, números ou hífen. Não use espaços e não deixe só números."
                />
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={reiniciarDepois}
                    onChange={(e) => setReiniciarDepois(e.target.checked)}
                    className="mt-0.5 size-4 shrink-0 accent-primary"
                  />
                  <span>Reiniciar depois</span>
                </label>
                {reiniciarDepois && (
                  <>
                    <Selecao
                      rotulo="Aviso para quem está usando (tempo antes de reiniciar)"
                      value={prazo}
                      onChange={(e) => setPrazo(Number(e.target.value))}
                    >
                      {PRAZOS.map((p) => (
                        <option key={p.segundos} value={p.segundos}>
                          {p.texto}
                        </option>
                      ))}
                    </Selecao>
                    <AvisoDoReinicio prazo={prazo} />
                  </>
                )}
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={atualizarNomeSistema}
                    onChange={(e) => setAtualizarNomeSistema(e.target.checked)}
                    className="mt-0.5 size-4 shrink-0 accent-primary"
                  />
                  <span>Atualizar também o nome no sistema</span>
                </label>
                <p className="text-xs text-muted-foreground">
                  Só atualizamos este cadastro se o Windows confirmar a troca.
                </p>
              </>
            )}
            {escolhida === 'correcao_profunda' && (
              <Alerta tipo="aviso">
                A máquina fica mais lenta enquanto isso e o pedido leva até 1 hora. Prefira um
                horário em que ninguém esteja usando.
              </Alerta>
            )}
            {escolhida === 'rede_redefinir' && (
              <Alerta tipo="aviso">
                A conexão da máquina cai por um instante. Depois, reinicie o computador (use a ação
                de reiniciar com aviso) para a redefinição valer.
              </Alerta>
            )}
            {escolhida === 'reiniciar' && (
              <>
                <Selecao
                  rotulo="Aviso para quem está usando (tempo antes de reiniciar)"
                  value={prazo}
                  onChange={(e) => setPrazo(Number(e.target.value))}
                >
                  {PRAZOS.map((p) => (
                    <option key={p.segundos} value={p.segundos}>
                      {p.texto}
                    </option>
                  ))}
                </Selecao>
                <AvisoDoReinicio prazo={prazo} />
              </>
            )}
            {pedir.erroGeral && <Alerta tipo="erro">{mensagemDeErro(pedir.erroGeral)}</Alerta>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variante="secundario" onClick={() => setEscolhida(null)}>
                Cancelar
              </Button>
              <Button
                carregando={pedir.isPending}
                disabled={
                  escolhida === 'renomear_computador' && !NOME_COMPUTADOR_REGEX.test(nomeNovo)
                }
                onClick={() => pedir.mutate(escolhida)}
              >
                Confirmar
              </Button>
            </div>
          </div>
        )}
      </Dialogo>
    </div>
  );
}
