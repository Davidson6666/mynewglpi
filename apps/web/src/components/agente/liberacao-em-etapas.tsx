import {
  MAX_ALVOS_PILOTO,
  type PilotoDoAgente,
  type PlataformaAgente,
  type VersaoDoAgente,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AreaTexto, classeInput } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { ClienteResumo, MaquinaResumo } from '@/lib/tipos';
import { formatarDataHora } from '@/lib/utils';

const ROTULO_ESTADO = {
  ativo: 'Em andamento',
  pausado: 'Pausado',
  encerrado: 'Encerrado',
  promovido: 'Virou a estável',
} as const;

const COR_ESTADO = {
  ativo: 'bg-[var(--status-resolvido-bg)] text-[var(--status-resolvido-fg)]',
  pausado: 'bg-[var(--status-aguardando-bg)] text-[var(--status-aguardando-fg)]',
  encerrado: 'bg-[var(--status-fechado-bg)] text-[var(--status-fechado-fg)]',
  promovido: 'bg-[var(--status-fechado-bg)] text-[var(--status-fechado-fg)]',
} as const;

type AcaoDoPiloto = 'retomar' | 'promover' | 'encerrar';

const TEXTO_DA_ACAO: Record<AcaoDoPiloto, { titulo: string; botao: string; explicacao: string }> = {
  retomar: {
    titulo: 'Retomar o piloto?',
    botao: 'Retomar',
    explicacao:
      'O piloto volta a ser oferecido aos alvos. A contagem de máquinas sem sinal recomeça agora: só as atualizações feitas daqui em diante entram na conta da pausa automática.',
  },
  promover: {
    titulo: 'Promover para estável?',
    botao: 'Promover para estável',
    explicacao:
      'Esta versão passa a ser oferecida a todas as máquinas da plataforma, não só aos alvos. O piloto termina.',
  },
  encerrar: {
    titulo: 'Encerrar o piloto?',
    botao: 'Encerrar piloto',
    explicacao:
      'Os alvos voltam a receber só a versão estável. Quem já atualizou fica na versão do piloto: o agente não volta para uma versão mais velha.',
  },
};

/** "0.10.0" is newer than "0.9.0". The server checks this again; here it only keeps useless versions out of the list. */
function maisNova(a: string, b: string): boolean {
  const pa = a.split('.').map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

interface AlvoEscolhido {
  clienteId: string;
  clienteNome: string;
  maquinaId: string | null;
  maquinaNome: string | null;
}

const chaveDoAlvo = (a: { clienteId: string; maquinaId: string | null }) => `${a.clienteId}:${a.maquinaId ?? 'todo'}`;

/**
 * "Liberação em etapas" (administrator only): offer a published version first to chosen customers and machines, watch how they do,
 * then make it the stable version or end the pilot. The pause is automatic (the server pauses when the machines that updated go
 * silent); here the administrator only resumes. Desenho: docs/superpowers/specs/2026-12-03-liberacao-em-etapas-design.md.
 */
export function LiberacaoEmEtapas({
  plataforma,
  versoes,
}: {
  plataforma: PlataformaAgente;
  versoes: VersaoDoAgente[];
}) {
  const q = useQuery({
    queryKey: ['agente-pilotos'],
    queryFn: () => api<PilotoDoAgente[]>('/api/agente/pilotos'),
  });
  const [criando, setCriando] = useState(false);
  const [acao, setAcao] = useState<{ tipo: AcaoDoPiloto; piloto: PilotoDoAgente } | null>(null);
  const [feito, setFeito] = useState<string | null>(null);

  const daPlataforma = (q.data ?? []).filter((p) => p.plataforma === plataforma);
  const vivo = daPlataforma.find((p) => p.estado === 'ativo' || p.estado === 'pausado') ?? null;
  const ultimo = vivo ? null : (daPlataforma[0] ?? null);
  const estavel = versoes.find((v) => v.estavel) ?? null;
  const candidatas = versoes.filter((v) => !estavel || maisNova(v.versao, estavel.versao));

  const atualizar = [['agente-pilotos'], ['agente-distribuicao', plataforma]];
  const envioAcao = useEnvio(
    (corpo: { tipo: AcaoDoPiloto; id: string; motivo: string }) =>
      api<PilotoDoAgente>(`/api/agente/pilotos/${corpo.id}/${corpo.tipo}`, { corpo: { motivo: corpo.motivo } }),
    atualizar,
  );

  const confirmar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!acao) return;
    const motivo = String(new FormData(e.currentTarget).get('motivo') ?? '').trim();
    const { tipo, piloto } = acao;
    envioAcao.mutate(
      { tipo, id: piloto.id, motivo },
      {
        onSuccess: () => {
          setAcao(null);
          setFeito(
            tipo === 'retomar'
              ? `O piloto ${piloto.versao} voltou a ser oferecido.`
              : tipo === 'promover'
                ? `A versão ${piloto.versao} agora é a oferecida a todas as máquinas.`
                : `O piloto ${piloto.versao} foi encerrado.`,
          );
        },
      },
    );
  };

  return (
    <section aria-labelledby="titulo-piloto" className="rounded-card border border-border bg-background p-4">
      <h2 id="titulo-piloto" className="text-base font-semibold">
        Liberação em etapas
      </h2>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        Ofereça uma versão nova primeiro a poucas máquinas ou clientes. Se as máquinas que atualizaram sumirem, a
        oferta pausa sozinha e a equipe é avisada no Telegram.
      </p>
      {feito && (
        <div className="mt-3">
          <Alerta tipo="sucesso">{feito}</Alerta>
        </div>
      )}
      {q.isPending && <Carregando />}
      {q.isError && <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />}
      {q.data && vivo && (
        <div className="mt-3 rounded-card border border-border p-3" data-testid="cartao-piloto">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="tabular text-base">{vivo.versao}</strong>
            <span className={`rounded-control px-1.5 py-0.5 text-xs font-medium ${COR_ESTADO[vivo.estado]}`}>
              {ROTULO_ESTADO[vivo.estado]}
            </span>
          </div>
          {vivo.estado === 'pausado' && (
            <div className="mt-2">
              <Alerta tipo="aviso">
                O piloto está pausado: nenhuma máquina-alvo recebe versão nova até você retomar. Veja se as máquinas
                que atualizaram estão ligadas antes de retomar.
              </Alerta>
            </div>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            Começou em {formatarDataHora(vivo.criadoEm)}
            {vivo.motivo ? ` · ${vivo.motivo}` : ''}
          </p>
          <p className="mt-2 text-sm font-medium">Quem recebe</p>
          <ul className="mt-1 flex flex-col gap-0.5 text-sm">
            {vivo.alvos.map((a) => (
              <li key={chaveDoAlvo(a)}>
                {a.maquinaId ? (
                  <>
                    Máquina <strong>{a.maquinaNome}</strong> · {a.clienteNome}
                  </>
                ) : (
                  <>
                    Cliente inteiro: <strong>{a.clienteNome}</strong>
                  </>
                )}
              </li>
            ))}
          </ul>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            {[
              ['Máquinas nos alvos', vivo.andamento.maquinas],
              ['Atualizaram', vivo.andamento.atualizaram],
              ['Online agora', vivo.andamento.online],
              ['Sem sinal', vivo.andamento.semSinal],
            ].map(([rotulo, valor]) => (
              <div key={rotulo} className="rounded-control bg-muted px-2 py-1.5">
                <dt className="text-xs text-muted-foreground">{rotulo}</dt>
                <dd className="tabular text-base font-semibold">{valor}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            {vivo.estado === 'pausado' && (
              <Button onClick={() => setAcao({ tipo: 'retomar', piloto: vivo })}>Retomar</Button>
            )}
            {vivo.estado === 'ativo' && (
              <Button onClick={() => setAcao({ tipo: 'promover', piloto: vivo })}>Promover para estável</Button>
            )}
            <Button variante="secundario" onClick={() => setAcao({ tipo: 'encerrar', piloto: vivo })}>
              Encerrar piloto
            </Button>
          </div>
        </div>
      )}
      {q.data && !vivo && (
        <div className="mt-3">
          <p>Nenhum piloto agora.</p>
          {ultimo && (
            <p className="mt-1 text-xs text-muted-foreground">
              O último foi a versão {ultimo.versao}: {ROTULO_ESTADO[ultimo.estado].toLowerCase()}.
            </p>
          )}
          <div className="mt-3">
            <Button
              variante="secundario"
              disabled={candidatas.length === 0}
              onClick={() => {
                setFeito(null);
                setCriando(true);
              }}
            >
              Oferecer em piloto…
            </Button>
            {candidatas.length === 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                Publique uma versão mais nova que a estável para poder oferecê-la em piloto.
              </p>
            )}
          </div>
        </div>
      )}

      <Dialogo
        aberto={acao !== null}
        aoFechar={() => setAcao(null)}
        titulo={acao ? TEXTO_DA_ACAO[acao.tipo].titulo : ''}
      >
        {acao && (
          <form onSubmit={confirmar} className="flex flex-col gap-3" noValidate>
            <p>{TEXTO_DA_ACAO[acao.tipo].explicacao}</p>
            <AreaTexto
              rotulo="Por quê? (fica registrado na auditoria)"
              name="motivo"
              required
              minLength={3}
              maxLength={300}
              rows={3}
              erro={envioAcao.campos.motivo}
            />
            {envioAcao.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envioAcao.erroGeral)}</Alerta>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" carregando={envioAcao.isPending}>
                {TEXTO_DA_ACAO[acao.tipo].botao}
              </Button>
              <Button type="button" variante="secundario" onClick={() => setAcao(null)}>
                Cancelar
              </Button>
            </div>
          </form>
        )}
      </Dialogo>

      <Dialogo aberto={criando} aoFechar={() => setCriando(false)} titulo="Oferecer em piloto">
        <FormularioDoPiloto
          plataforma={plataforma}
          candidatas={candidatas}
          aoCancelar={() => setCriando(false)}
          aoCriar={(p) => {
            setCriando(false);
            setFeito(`O piloto ${p.versao} começou.`);
          }}
        />
      </Dialogo>
    </section>
  );
}

function FormularioDoPiloto({
  plataforma,
  candidatas,
  aoCancelar,
  aoCriar,
}: {
  plataforma: PlataformaAgente;
  candidatas: VersaoDoAgente[];
  aoCancelar: () => void;
  aoCriar: (p: PilotoDoAgente) => void;
}) {
  const [versaoId, setVersaoId] = useState(candidatas[0]?.id ?? '');
  const [busca, setBusca] = useState('');
  const [alvos, setAlvos] = useState<AlvoEscolhido[]>([]);
  // The customer whose machines are open for picking.
  const [aberto, setAberto] = useState<ClienteResumo | null>(null);

  const clientes = useQuery({
    queryKey: ['clientes', ''],
    queryFn: () => api<ClienteResumo[]>('/api/clientes'),
  });
  const maquinas = useQuery({
    queryKey: ['maquinas', aberto?.id, false],
    queryFn: () => api<MaquinaResumo[]>(`/api/maquinas?clienteId=${aberto?.id}`),
    enabled: !!aberto,
  });

  const envio = useEnvio(
    (corpo: { plataforma: PlataformaAgente; versaoId: string; alvos: { clienteId: string; maquinaId: string | null }[]; motivo: string }) =>
      api<PilotoDoAgente>('/api/agente/pilotos', { corpo }),
    [['agente-pilotos']],
  );

  const termo = busca.trim().toLowerCase();
  const achados = termo
    ? (clientes.data ?? [])
        .filter((c) => c.ativo && `${c.nome} ${c.nomeFantasia ?? ''} ${c.codigoCliente}`.toLowerCase().includes(termo))
        .slice(0, 8)
    : [];
  const escolhidos = new Set(alvos.map(chaveDoAlvo));
  const cheio = alvos.length >= MAX_ALVOS_PILOTO;

  const adicionar = (a: AlvoEscolhido) => {
    if (!escolhidos.has(chaveDoAlvo(a)) && !cheio) setAlvos([...alvos, a]);
  };
  const tirar = (a: AlvoEscolhido) => setAlvos(alvos.filter((x) => chaveDoAlvo(x) !== chaveDoAlvo(a)));

  const enviar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const motivo = String(new FormData(e.currentTarget).get('motivo') ?? '').trim();
    envio.mutate(
      { plataforma, versaoId, alvos: alvos.map((a) => ({ clienteId: a.clienteId, maquinaId: a.maquinaId })), motivo },
      { onSuccess: aoCriar },
    );
  };

  return (
    <form onSubmit={enviar} className="flex flex-col gap-3" noValidate>
      <div>
        <label htmlFor="versao-piloto" className="mb-1 block text-sm font-medium">
          Versão
        </label>
        <select id="versao-piloto" value={versaoId} onChange={(e) => setVersaoId(e.target.value)} className={classeInput}>
          {candidatas.map((v) => (
            <option key={v.id} value={v.id}>
              {v.versao}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-muted-foreground">Só aparecem versões publicadas e mais novas que a estável.</p>
      </div>

      <div>
        <label htmlFor="busca-piloto" className="mb-1 block text-sm font-medium">
          Buscar cliente
        </label>
        <input
          id="busca-piloto"
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          className={classeInput}
          autoComplete="off"
        />
        {clientes.isPending && <p className="mt-1 text-xs text-muted-foreground">Carregando clientes…</p>}
        {termo && achados.length === 0 && !clientes.isPending && (
          <p className="mt-1 text-sm text-muted-foreground">Nenhum cliente com esse nome.</p>
        )}
        {achados.length > 0 && (
          <ul className="mt-2 flex flex-col divide-y divide-border rounded-control border border-border">
            {achados.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5">
                <span className="min-w-0 break-words text-sm">{c.nome}</span>
                <span className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variante="secundario"
                    onClick={() => adicionar({ clienteId: c.id, clienteNome: c.nome, maquinaId: null, maquinaNome: null })}
                    disabled={escolhidos.has(`${c.id}:todo`) || cheio}
                  >
                    Cliente inteiro
                  </Button>
                  <Button type="button" variante="secundario" onClick={() => setAberto(aberto?.id === c.id ? null : c)}>
                    {aberto?.id === c.id ? 'Esconder máquinas' : 'Escolher máquinas'}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {aberto && (
        <div className="rounded-control border border-border p-2">
          <p className="text-sm font-medium">Máquinas de {aberto.nome}</p>
          {maquinas.isPending && <p className="text-xs text-muted-foreground">Carregando máquinas…</p>}
          {maquinas.isError && <Alerta tipo="erro">{mensagemDeErro(maquinas.error)}</Alerta>}
          {maquinas.data?.length === 0 && <p className="text-sm text-muted-foreground">Este cliente não tem máquinas.</p>}
          <ul className="mt-1 flex max-h-48 flex-col divide-y divide-border overflow-y-auto">
            {maquinas.data?.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="min-w-0 break-words text-sm">{m.nome}</span>
                <Button
                  type="button"
                  variante="secundario"
                  aria-label={`Adicionar a máquina ${m.nome}`}
                  onClick={() => adicionar({ clienteId: aberto.id, clienteNome: aberto.nome, maquinaId: m.id, maquinaNome: m.nome })}
                  disabled={escolhidos.has(`${aberto.id}:${m.id}`) || cheio}
                >
                  Adicionar
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <p className="text-sm font-medium" aria-live="polite">
          {alvos.length === 0
            ? 'Nenhum alvo escolhido ainda.'
            : `${alvos.length} ${alvos.length === 1 ? 'alvo escolhido' : 'alvos escolhidos'}`}
        </p>
        {cheio && <p className="text-xs text-muted-foreground">O limite é de {MAX_ALVOS_PILOTO} alvos.</p>}
        <ul className="mt-1 flex flex-col gap-1">
          {alvos.map((a) => (
            <li key={chaveDoAlvo(a)} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="min-w-0 break-words">
                {a.maquinaId ? `Máquina ${a.maquinaNome} · ${a.clienteNome}` : `Cliente inteiro: ${a.clienteNome}`}
              </span>
              <Button
                type="button"
                variante="fantasma"
                aria-label={`Tirar ${a.maquinaId ? a.maquinaNome : a.clienteNome} da lista`}
                onClick={() => tirar(a)}
              >
                Tirar
              </Button>
            </li>
          ))}
        </ul>
      </div>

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
        <Button type="submit" carregando={envio.isPending} disabled={alvos.length === 0 || !versaoId}>
          Oferecer em piloto
        </Button>
        <Button type="button" variante="secundario" onClick={aoCancelar}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
