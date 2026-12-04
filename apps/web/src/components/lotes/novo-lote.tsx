import {
  AJUSTES_SEM_DESFAZER,
  MAX_MAQUINAS_LOTE,
  ROTULO_AJUSTE,
  ROTULO_MOTIVO_PULO,
  fraseDoLote,
  fraseDoLoteConfere,
  loteExigeFrase,
  type AcaoDoLote,
  type IdDeAjuste,
  type LoteDeAjustes,
  type MotivoPulo,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { classeInput } from '@/components/ui/campo';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { ClienteResumo, MaquinaResumo } from '@/lib/tipos';
import { EscolherAjustes } from './escolher-ajustes';
import { usePacotes } from './pacotes';

const SOLTOS = '__soltos';

interface Previa {
  entram: number;
  puladas: { maquinaId: string; motivo: MotivoPulo }[];
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/**
 * The body of the "Novo lote" window: a customer, up to 100 of its machines, a package (or loose tweaks) and apply or undo. Before
 * launching it asks the server who would enter and who would be skipped (the same function, rolled back), and asks for the typed
 * phrase when a tweak is advanced or cannot be undone.
 */
export function NovoLote({ aoFechar }: { aoFechar: () => void }) {
  const [busca, setBusca] = useState('');
  const [cliente, setCliente] = useState<ClienteResumo | null>(null);
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [acao, setAcao] = useState<AcaoDoLote>('aplicar');
  const [escolha, setEscolha] = useState('');
  const [soltos, setSoltos] = useState<IdDeAjuste[]>([]);
  const [digitada, setDigitada] = useState('');

  const clientes = useQuery({ queryKey: ['clientes', ''], queryFn: () => api<ClienteResumo[]>('/api/clientes') });
  const maquinas = useQuery({
    queryKey: ['maquinas', cliente?.id, false],
    queryFn: () => api<MaquinaResumo[]>(`/api/maquinas?clienteId=${cliente?.id}`),
    enabled: !!cliente,
  });
  const pacotes = usePacotes();

  const doCliente = (maquinas.data ?? []).filter((m) => m.ativo);
  const nomes = new Map(doCliente.map((m) => [m.id, m.nome]));
  const pacotesDoCliente = (pacotes.data ?? []).filter((p) => p.clienteId === null || p.clienteId === cliente?.id);
  const pacote = pacotesDoCliente.find((p) => p.id === escolha) ?? null;
  const ajustes: IdDeAjuste[] = escolha === SOLTOS ? soltos : (pacote?.ajustes ?? []);

  const termo = busca.trim().toLowerCase();
  const achados = termo
    ? (clientes.data ?? [])
        .filter((c) => c.ativo && `${c.nome} ${c.nomeFantasia ?? ''} ${c.codigoCliente}`.toLowerCase().includes(termo))
        .slice(0, 8)
    : [];

  const idsMarcados = marcadas.filter((id) => nomes.has(id));
  const previa = useQuery({
    queryKey: ['lote-previa', cliente?.id, idsMarcados.join(',')],
    queryFn: () => api<Previa>('/api/lotes-ajustes/previa', { corpo: { clienteId: cliente?.id, maquinaIds: idsMarcados } }),
    enabled: !!cliente && idsMarcados.length > 0,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });

  const lancar = useEnvio(
    (corpo: Record<string, unknown>) => api<LoteDeAjustes>('/api/lotes-ajustes', { corpo }),
    [['lotes-ajustes']],
    aoFechar,
  );

  const alternar = (id: string, sim: boolean) => setMarcadas(sim ? [...marcadas.filter((x) => x !== id), id] : marcadas.filter((x) => x !== id));
  const marcarTodas = () => setMarcadas(doCliente.slice(0, MAX_MAQUINAS_LOTE).map((m) => m.id));

  const entram = previa.data?.entram ?? 0;
  const exigeFrase = ajustes.length > 0 && loteExigeFrase(ajustes, acao);
  const fraseCerta = !exigeFrase || fraseDoLoteConfere(digitada, entram);
  const semVolta = acao === 'desfazer' ? ajustes.filter((a) => AJUSTES_SEM_DESFAZER.includes(a)) : [];
  const podeLancar =
    !!cliente && idsMarcados.length > 0 && ajustes.length > 0 && semVolta.length === 0 && !!previa.data && entram > 0 && fraseCerta;

  const enviar = () => {
    if (!cliente) return;
    lancar.mutate({
      clienteId: cliente.id,
      maquinaIds: idsMarcados,
      acao,
      ...(escolha === SOLTOS ? { ajustes: soltos } : { pacoteId: escolha }),
      ...(exigeFrase ? { frase: digitada } : {}),
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {!cliente ? (
        <div>
          <label htmlFor="busca-lote" className="mb-1 block text-sm font-medium">
            Buscar cliente
          </label>
          <input id="busca-lote" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} className={classeInput} autoComplete="off" />
          {clientes.isPending && <p className="mt-1 text-xs text-muted-foreground">Carregando clientes…</p>}
          {termo && achados.length === 0 && !clientes.isPending && <p className="mt-1 text-sm text-muted-foreground">Nenhum cliente com esse nome.</p>}
          {achados.length > 0 && (
            <ul className="mt-2 flex flex-col divide-y divide-border rounded-control border border-border">
              {achados.map((c) => (
                <li key={c.id}>
                  <button type="button" className="w-full break-words px-3 py-2 text-left text-sm hover:bg-surface" onClick={() => setCliente(c)}>
                    {c.nome}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted-foreground">Um lote é de um cliente só.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 break-words">
              Cliente: <strong>{cliente.nome}</strong>
            </p>
            <Button
              variante="secundario"
              tamanho="pequeno"
              onClick={() => {
                setCliente(null);
                setMarcadas([]);
                setEscolha('');
              }}
            >
              Trocar cliente
            </Button>
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">Máquinas</legend>
            {maquinas.isPending && <p className="text-sm text-muted-foreground">Carregando máquinas…</p>}
            {maquinas.isError && <Alerta tipo="erro">{mensagemDeErro(maquinas.error)}</Alerta>}
            {maquinas.data && doCliente.length === 0 && <p className="text-sm text-muted-foreground">Esse cliente não tem máquina ativa.</p>}
            {doCliente.length > 0 && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm">{plural(idsMarcados.length, 'máquina marcada', 'máquinas marcadas')}</p>
                  <div className="flex gap-2">
                    <Button type="button" variante="secundario" tamanho="pequeno" onClick={marcarTodas}>
                      Marcar todas
                    </Button>
                    <Button type="button" variante="secundario" tamanho="pequeno" onClick={() => setMarcadas([])}>
                      Desmarcar
                    </Button>
                  </div>
                </div>
                {doCliente.length > MAX_MAQUINAS_LOTE && (
                  <p className="text-xs text-muted-foreground">Cada lote leva até {MAX_MAQUINAS_LOTE} máquinas. “Marcar todas” marca as {MAX_MAQUINAS_LOTE} primeiras.</p>
                )}
                <ul className="max-h-48 overflow-y-auto rounded-control border border-border p-2">
                  {doCliente.map((m) => (
                    <li key={m.id}>
                      <label className="flex items-start gap-2 py-0.5 text-sm">
                        <input
                          type="checkbox"
                          className="mt-1 size-4 shrink-0"
                          checked={marcadas.includes(m.id)}
                          disabled={!marcadas.includes(m.id) && marcadas.length >= MAX_MAQUINAS_LOTE}
                          onChange={(e) => alternar(m.id, e.target.checked)}
                        />
                        <span className="min-w-0 break-words">{m.nome}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </fieldset>

          <fieldset className="flex flex-wrap gap-4">
            <legend className="mb-1 font-medium">O que fazer</legend>
            {(['aplicar', 'desfazer'] as const).map((a) => (
              <label key={a} className="flex items-center gap-2 text-sm">
                <input type="radio" name="acao-do-lote" checked={acao === a} onChange={() => setAcao(a)} />
                {a === 'aplicar' ? 'Aplicar' : 'Desfazer'}
              </label>
            ))}
          </fieldset>

          <div>
            <label htmlFor="pacote-do-lote" className="mb-1 block font-medium">
              Pacote
            </label>
            <select id="pacote-do-lote" value={escolha} onChange={(e) => setEscolha(e.target.value)} className={classeInput}>
              <option value="">Escolha um pacote…</option>
              {pacotesDoCliente.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.clienteId === null ? `${p.nome} (geral)` : p.nome}
                </option>
              ))}
              <option value={SOLTOS}>Escolher ajustes soltos</option>
            </select>
            {escolha === SOLTOS && (
              <div className="mt-2">
                <EscolherAjustes marcados={soltos} aoMudar={setSoltos} />
              </div>
            )}
            {pacote && <p className="mt-2 break-words text-xs text-muted-foreground">{pacote.ajustes.map((a) => ROTULO_AJUSTE[a]).join(' · ')}</p>}
          </div>

          {semVolta.length > 0 && (
            <Alerta tipo="aviso">Estes ajustes não têm desfazer: {semVolta.map((a) => ROTULO_AJUSTE[a]).join(', ')}. Tire-os do pacote para desfazer o resto.</Alerta>
          )}

          {idsMarcados.length > 0 && previa.isPending && <p className="text-sm text-muted-foreground">Conferindo as máquinas…</p>}
          {previa.isError && <Alerta tipo="erro">{mensagemDeErro(previa.error)}</Alerta>}
          {previa.data && (
            <div className="flex flex-col gap-2">
              <Alerta tipo={previa.data.puladas.length === 0 ? 'sucesso' : 'aviso'}>
                {plural(previa.data.entram, 'máquina entra', 'máquinas entram')}, {plural(previa.data.puladas.length, 'será pulada', 'serão puladas')}.
              </Alerta>
              {previa.data.puladas.length > 0 && (
                <ul className="flex flex-col divide-y divide-border text-sm">
                  {previa.data.puladas.map((p) => (
                    <li key={p.maquinaId} className="py-1.5">
                      <span className="block break-words font-medium">{nomes.get(p.maquinaId) ?? 'Máquina'}</span>
                      <span className="block break-words text-xs text-muted-foreground">{ROTULO_MOTIVO_PULO[p.motivo]}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {exigeFrase && entram > 0 && (
            <div className="flex flex-col gap-1">
              <label htmlFor="frase-do-lote" className="text-sm">
                Há ajuste avançado ou sem desfazer na lista. Para confirmar, digite:
              </label>
              <strong className="break-words text-sm">{fraseDoLote(entram)}</strong>
              <input
                id="frase-do-lote"
                aria-label="Frase de confirmação"
                value={digitada}
                onChange={(e) => setDigitada(e.target.value)}
                className={classeInput}
                autoComplete="off"
              />
            </div>
          )}
        </>
      )}

      {lancar.erroGeral && <Alerta tipo="erro">{mensagemDeErro(lancar.erroGeral)}</Alerta>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variante="secundario" onClick={aoFechar}>
          Cancelar
        </Button>
        <Button type="button" disabled={!podeLancar} carregando={lancar.isPending} onClick={enviar}>
          Lançar lote
        </Button>
      </div>
    </div>
  );
}
