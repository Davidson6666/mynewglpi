import { ROTULO_ESTADO_ANTIVIRUS, type EspecificacoesDaMaquina } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { formatarData, formatarDataHora } from '@/lib/utils';

const TIPO_DO_EQUIPAMENTO = { desktop: 'Desktop', notebook: 'Notebook', outro: 'Outro' } as const;
const ROTULO_CONEXAO = { wifi: 'Wi-Fi', cabo: 'Cabo', outro: 'Outro' } as const;

const GB = 1024 ** 3;
export function formatarBytes(b: number | null | undefined): string {
  if (b === null || b === undefined) return '—';
  if (b >= GB) return `${(b / GB).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`;
  return `${Math.round(b / 1024 ** 2).toLocaleString('pt-BR')} MB`;
}

function Item({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="break-words">{children || '—'}</dd>
    </div>
  );
}

export function Grupo({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section aria-label={titulo} className="rounded-card border border-border p-4">
      <h3 className="mb-2 text-sm font-semibold">{titulo}</h3>
      {children}
    </section>
  );
}

/**
 * The technical data the agent collected (processor, memory, video, disks, board, BIOS, system and antivirus). Team only. It
 * comes from its own route, which never carries the program list, the services or the AnyDesk ID.
 */
export function Especificacoes({ maquinaId }: { maquinaId: string }) {
  const q = useQuery({
    queryKey: ['especificacoes', maquinaId],
    queryFn: () =>
      api<{ especificacoes: EspecificacoesDaMaquina | null }>(
        `/api/maquinas/${maquinaId}/especificacoes`,
      ),
  });
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const e = q.data.especificacoes;
  if (!e) {
    return (
      <p className="text-muted-foreground">
        As especificações aparecem aqui quando o agente enviar o primeiro inventário.
      </p>
    );
  }
  const { hardware: h, sistema: s } = e;
  const semNovos = h.gpus === undefined && s.antivirus === undefined;
  const modulos = h.memoriaModulos ?? [];
  const tiposDeMemoria = [...new Set(modulos.map((m) => m.tipo).filter(Boolean))].join('/');
  const velocidades = [...new Set(modulos.map((m) => m.velocidadeMhz).filter(Boolean))];

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground">
        Lido pelo agente em {formatarDataHora(e.coletadoEm)}.
      </p>
      {semNovos && (
        <p className="rounded-card bg-surface p-3 text-xs">
          O agente desta máquina é de uma versão que ainda não envia placa de vídeo, antivírus e os
          detalhes da memória. Eles aparecem quando o agente for atualizado.
        </p>
      )}

      <Grupo titulo="Processador e memória">
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Item rotulo="Processador">{h.processador.modelo}</Item>
          <Item rotulo="Núcleos físicos">{h.processador.nucleos}</Item>
          <Item rotulo="Threads (processadores lógicos)">{h.threads}</Item>
          <Item rotulo="Velocidade do processador">
            {h.frequenciaMhz
              ? `${(h.frequenciaMhz / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} GHz`
              : null}
          </Item>
          <Item rotulo="Memória instalada">{formatarBytes(h.memoriaTotalBytes)}</Item>
          <Item rotulo="Tipo e velocidade da memória">
            {modulos.length
              ? [tiposDeMemoria, velocidades.length ? `${velocidades.join('/')} MHz` : null]
                  .filter(Boolean)
                  .join(' · ')
              : null}
          </Item>
        </dl>
        {modulos.length > 0 && (
          <ul className="mt-3 flex flex-col divide-y divide-border">
            {modulos.map((m, i) => (
              <li key={i} className="py-1.5 break-words">
                <span className="font-medium">Pente {i + 1}</span> ·{' '}
                {formatarBytes(m.capacidadeBytes)}
                {m.tipo ? ` ${m.tipo}` : ''}
                {m.velocidadeMhz ? ` · ${m.velocidadeMhz} MHz` : ''}
                <span className="text-muted-foreground">
                  {[m.fabricante, m.partNumber].filter(Boolean).length
                    ? ` · ${[m.fabricante, m.partNumber].filter(Boolean).join(' · ')}`
                    : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Grupo>

      <Grupo titulo="Placa de vídeo">
        {!h.gpus || h.gpus.length === 0 ? (
          <p className="text-muted-foreground">
            {h.gpus ? 'Nenhuma placa de vídeo informada.' : 'Ainda não coletada.'}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {h.gpus.map((g, i) => (
              <li key={i} className="py-1.5 break-words">
                <span className="font-medium">{g.modelo}</span>
                <span className="text-muted-foreground">
                  {g.memoriaBytes ? ` · ${formatarBytes(g.memoriaBytes)} de memória` : ''}
                  {g.driver ? ` · driver ${g.driver}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Grupo>

      <Grupo titulo="Discos">
        {h.discos.length === 0 ? (
          <p className="text-muted-foreground">Nenhum disco informado.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {h.discos.map((d, i) => (
              <li key={`${d.nome}-${i}`} className="py-1.5 break-words">
                <span className="font-medium">{d.nome}</span> · {d.tipo.toUpperCase()} ·{' '}
                {formatarBytes(d.tamanhoBytes)}
                {d.livreBytes !== null ? `, livre ${formatarBytes(d.livreBytes)}` : ''}
              </li>
            ))}
          </ul>
        )}
      </Grupo>

      {h.monitores !== undefined && (
        <Grupo titulo="Monitores">
          {h.monitores.length === 0 ? (
            <p className="text-muted-foreground">Nenhum monitor ativo informado.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {h.monitores.map((m, i) => (
                <li key={i} className="py-1.5 break-words">
                  <span className="font-medium">
                    {[m.fabricante, m.modelo].filter(Boolean).join(' ') || `Monitor ${i + 1}`}
                  </span>
                  <span className="text-muted-foreground">
                    {m.polegadas
                      ? ` · ${m.polegadas.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}"`
                      : ''}
                    {m.larguraPx && m.alturaPx ? ` · ${m.larguraPx} × ${m.alturaPx}` : ''}
                    {m.hz ? ` · ${m.hz} Hz` : ''}
                    {m.principal ? ' · principal' : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Grupo>
      )}

      <Grupo titulo="Equipamento, placa-mãe e BIOS">
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Item rotulo="Tipo de equipamento">
            {e.maquina.tipoEquipamento ? TIPO_DO_EQUIPAMENTO[e.maquina.tipoEquipamento] : null}
          </Item>
          <Item rotulo="Fabricante do equipamento">{e.maquina.fabricante}</Item>
          <Item rotulo="Modelo do equipamento">{e.maquina.modelo}</Item>
          <Item rotulo="Endereço físico (MAC) da placa de rede principal">
            {e.rede.macPrincipal}
          </Item>
          <Item rotulo="Conexão de rede">
            {e.rede.conexao ? ROTULO_CONEXAO[e.rede.conexao] : null}
          </Item>
          <Item rotulo="Navegadores instalados">{e.navegadores.join(', ')}</Item>
          <Item rotulo="Placa-mãe">
            {[h.placaMae?.fabricante, h.placaMae?.modelo].filter(Boolean).join(' ')}
          </Item>
          <Item rotulo="BIOS">
            {[h.bios?.fabricante, h.bios?.versao].filter(Boolean).join(' ')}
          </Item>
          <Item rotulo="Data da BIOS">{h.bios?.data}</Item>
        </dl>
      </Grupo>

      <Grupo titulo="Sistema e segurança">
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Item rotulo="Sistema">
            {[s.nome, s.versao, s.build && `build ${s.build}`, s.arquitetura]
              .filter(Boolean)
              .join(' · ')}
          </Item>
          <Item rotulo="Windows instalado em">
            {s.instaladoEm ? formatarData(s.instaladoEm) : null}
          </Item>
          <Item rotulo="Antivírus">
            {s.antivirus ? (
              <>
                {s.antivirus.produtos.length > 0 && (
                  <span className="font-medium">{s.antivirus.produtos.join(', ')} · </span>
                )}
                {ROTULO_ESTADO_ANTIVIRUS[s.antivirus.estado]}
              </>
            ) : null}
          </Item>
        </dl>
      </Grupo>
    </div>
  );
}
