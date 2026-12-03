import {
  PLATAFORMAS_AGENTE,
  ROTULO_MOTIVO_ATUALIZACAO,
  ROTULO_PLATAFORMA_AGENTE,
  type PlataformaAgente,
  type DistribuicaoDoAgente,
  type VersaoDoAgente,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { LiberacaoEmEtapas } from '@/components/agente/liberacao-em-etapas';
import { PublicarVersao } from '@/components/agente/publicar-versao';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AreaTexto, classeInput } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { formatarDataHora } from '@/lib/utils';
import { Cabecalho } from './placeholders';

const ROTULO_RESULTADO = {
  aplicada: 'Atualizada',
  recusada: 'Recusada',
  revertida: 'Voltou à antiga',
} as const;

function tamanhoLegivel(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
    : `${Math.ceil(bytes / 1024)} KB`;
}

/**
 * Which version of the agent is offered to the machines (administrator only, `gerenciar_configuracoes`). A version is signed on the
 * Cybertec computer and published here (since 2026-11-05: the server checks the signature before storing it); publishing does not
 * offer it. The administrator chooses the stable version, or pauses the distribution, and says why (it goes to the audit).
 */
export function AgenteVersoes() {
  // Each platform has its own stable version (the legacy agent, for Windows 7 and Server 2008 R2, is a separate build).
  const [plataforma, setPlataforma] = useState<PlataformaAgente>('windows-amd64');
  const q = useQuery({
    queryKey: ['agente-distribuicao', plataforma],
    queryFn: () => api<DistribuicaoDoAgente>(`/api/agente/distribuicao/${plataforma}`),
  });
  // null = the dialog is closed; { versao: null } = pause; { versao } = make this one stable.
  const [escolha, setEscolha] = useState<{ versao: VersaoDoAgente | null } | null>(null);
  const [feito, setFeito] = useState<string | null>(null);
  const envio = useEnvio(
    (corpo: { versaoId: string | null; motivo: string }) =>
      api<DistribuicaoDoAgente>(`/api/agente/distribuicao/${plataforma}`, { metodo: 'PUT', corpo }),
    [['agente-distribuicao', plataforma]],
  );
  const estavel = q.data?.versoes.find((v) => v.estavel) ?? null;

  const enviar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!escolha) return;
    const motivo = String(new FormData(e.currentTarget).get('motivo') ?? '').trim();
    const versao = escolha.versao;
    envio.mutate(
      { versaoId: versao?.id ?? null, motivo },
      {
        onSuccess: () => {
          setEscolha(null);
          setFeito(
            versao
              ? `A versão ${versao.versao} agora é a oferecida às máquinas.`
              : 'A distribuição está pausada: nenhuma máquina recebe versão nova.',
          );
        },
      },
    );
  };

  return (
    <>
      <Cabecalho titulo="Versões do agente" />
      <p className="mb-4 max-w-prose text-muted-foreground">
        O agente instalado nas máquinas só atualiza para uma versão assinada pela Cybertec. Aqui
        você escolhe qual versão é oferecida a elas, ou pausa a distribuição. A atualização
        automática só funciona nas máquinas em que ela foi ligada.
      </p>
      <div className="mb-4 max-w-md">
        <label htmlFor="plataforma-agente" className="mb-1 block text-sm font-medium">
          Plataforma
        </label>
        <select
          id="plataforma-agente"
          value={plataforma}
          onChange={(e) => {
            setPlataforma(e.target.value as PlataformaAgente);
            setFeito(null);
          }}
          className={classeInput}
        >
          {PLATAFORMAS_AGENTE.map((p) => (
            <option key={p} value={p}>
              {ROTULO_PLATAFORMA_AGENTE[p]}
            </option>
          ))}
        </select>
      </div>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && (
        <div className="flex flex-col gap-4">
          {feito && <Alerta tipo="sucesso">{feito}</Alerta>}

          <section
            aria-labelledby="titulo-situacao"
            className="rounded-card border border-border bg-background p-4"
          >
            <h2 id="titulo-situacao" className="text-base font-semibold">
              Situação
            </h2>
            {estavel ? (
              <p className="mt-2">
                Versão oferecida às máquinas: <strong className="tabular">{estavel.versao}</strong>.
              </p>
            ) : (
              <p className="mt-2">
                <span className="rounded-control bg-[var(--status-aguardando-bg)] px-1.5 py-0.5 text-xs font-medium text-[var(--status-aguardando-fg)]">
                  Pausada
                </span>{' '}
                Nenhuma versão está sendo oferecida às máquinas.
              </p>
            )}
            {q.data.alteradoEm && (
              <p className="mt-1 text-xs text-muted-foreground">
                Última mudança: {formatarDataHora(q.data.alteradoEm)}.
              </p>
            )}
            {estavel && (
              <div className="mt-3">
                <Button variante="secundario" onClick={() => setEscolha({ versao: null })}>
                  Pausar a distribuição
                </Button>
              </div>
            )}
          </section>

          <LiberacaoEmEtapas plataforma={plataforma} versoes={q.data.versoes} />

          <PublicarVersao />

          <section
            aria-labelledby="titulo-versoes"
            className="rounded-card border border-border bg-background p-4"
          >
            <h2 id="titulo-versoes" className="text-base font-semibold">
              Versões publicadas
            </h2>
            {q.data.versoes.length === 0 ? (
              <div className="mt-2">
                <Vazio titulo="Nenhuma versão publicada">
                  Uma versão nova é assinada no computador da Cybertec e publicada no bloco acima.
                  Ela aparece aqui, parada: só vira a oferecida quando você escolher.
                </Vazio>
              </div>
            ) : (
              <ul className="mt-2 flex flex-col divide-y divide-border">
                {q.data.versoes.map((v) => (
                  <li
                    key={v.id}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2"
                  >
                    <div className="min-w-0">
                      <p>
                        <strong className="tabular">{v.versao}</strong>{' '}
                        {v.estavel && (
                          <span className="ml-1 rounded-control bg-[var(--status-resolvido-bg)] px-1.5 py-0.5 text-xs font-medium text-[var(--status-resolvido-fg)]">
                            Oferecida
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Publicada em {formatarDataHora(v.publicadoEm)} · {tamanhoLegivel(v.tamanho)}{' '}
                        · soma de conferência{' '}
                        <span className="tabular" title={v.sha256}>
                          {v.sha256.slice(0, 12)}…
                        </span>
                      </p>
                    </div>
                    {!v.estavel && (
                      <Button variante="secundario" onClick={() => setEscolha({ versao: v })}>
                        Oferecer esta versão
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            aria-labelledby="titulo-resultados"
            className="rounded-card border border-border bg-background p-4"
          >
            <h2 id="titulo-resultados" className="text-base font-semibold">
              Como foram as tentativas nos últimos 30 dias
            </h2>
            {q.data.ultimosResultados.length === 0 ? (
              <p className="mt-2 text-muted-foreground">Nenhuma máquina tentou atualizar ainda.</p>
            ) : (
              <ul className="mt-2 flex flex-col divide-y divide-border">
                {q.data.ultimosResultados.map((r) => (
                  <li
                    key={`${r.resultado}-${r.motivo}`}
                    className="flex flex-wrap justify-between gap-x-4 py-1.5"
                  >
                    <span>
                      <strong>{ROTULO_RESULTADO[r.resultado]}</strong> ·{' '}
                      {ROTULO_MOTIVO_ATUALIZACAO[r.motivo]}
                    </span>
                    <span className="tabular">
                      {r.total} {r.total === 1 ? 'máquina' : 'máquinas'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      <Dialogo
        aberto={escolha !== null}
        aoFechar={() => setEscolha(null)}
        titulo={
          escolha?.versao ? `Oferecer a versão ${escolha.versao.versao}?` : 'Pausar a distribuição?'
        }
      >
        <form onSubmit={enviar} className="flex flex-col gap-3" noValidate>
          <p>
            {escolha?.versao
              ? 'As máquinas com a atualização automática ligada vão receber esta versão na próxima consulta (a cada 6 horas). Máquinas que já estão nela ou numa mais nova não mudam.'
              : 'Nenhuma máquina vai receber versão nova até você escolher uma. O que já está instalado continua como está.'}
          </p>
          <AreaTexto
            rotulo="Por quê? (fica registrado na auditoria)"
            name="motivo"
            required
            minLength={3}
            maxLength={300}
            rows={3}
            erro={envio.campos.motivo}
          />
          {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" carregando={envio.isPending}>
              {escolha?.versao ? 'Oferecer esta versão' : 'Pausar'}
            </Button>
            <Button type="button" variante="secundario" onClick={() => setEscolha(null)}>
              Cancelar
            </Button>
          </div>
        </form>
      </Dialogo>
    </>
  );
}
