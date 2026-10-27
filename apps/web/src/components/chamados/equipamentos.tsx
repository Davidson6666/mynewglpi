import {
  registrarEntradaSchema,
  registrarSaidaSchema,
  type EquipamentoDoChamado,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { ErroDaApi, api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { formatarDataHora } from '@/lib/utils';

function textoDoErro(e: unknown): string {
  if (e instanceof ErroDaApi) {
    const campos = Object.values(e.campos);
    if (campos.length > 0) return campos.join(' ');
  }
  return mensagemDeErro(e);
}

/**
 * The customer equipment that came into the store for this ticket (stage 6, D8): who handed it in, who received it, and, when it
 * goes back, to whom, by whom and why. A piece without an exit is "em posse da loja". Team only.
 */
export function EquipamentosDoChamado({
  chamadoId,
  podeRegistrar,
  chamadoFechado,
}: {
  chamadoId: string;
  podeRegistrar: boolean;
  chamadoFechado: boolean;
}) {
  const chave = ['equipamentos', chamadoId];
  const q = useQuery({
    queryKey: chave,
    queryFn: () => api<EquipamentoDoChamado[]>(`/api/chamados/${chamadoId}/equipamentos`),
  });
  const [entrando, setEntrando] = useState(false);
  const [saindo, setSaindo] = useState<EquipamentoDoChamado | null>(null);
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const lista = q.data;
  if (lista.length === 0 && (!podeRegistrar || chamadoFechado)) return null;
  return (
    <section
      aria-label="Equipamentos do cliente na loja"
      className="rounded-card border border-border p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Equipamentos do cliente na loja</h2>
        {podeRegistrar && !chamadoFechado && (
          <Button variante="secundario" tamanho="pequeno" onClick={() => setEntrando(true)}>
            Registrar entrada
          </Button>
        )}
      </div>
      {lista.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum equipamento recebido neste chamado.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {lista.map((e) => (
            <li key={e.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium break-words">{e.descricao}</span>
                <span
                  className={
                    e.saidaEm
                      ? 'rounded-control bg-[var(--status-resolvido-bg)] px-1.5 py-0.5 text-xs font-medium text-[var(--status-resolvido-fg)]'
                      : 'rounded-control bg-[var(--status-aguardando-bg)] px-1.5 py-0.5 text-xs font-medium text-[var(--status-aguardando-fg)]'
                  }
                >
                  {e.saidaEm ? 'Devolvido' : 'Em posse da loja'}
                </span>
              </span>
              <span className="text-xs text-muted-foreground break-words">
                {[
                  e.identificacao && `Identificação ${e.identificacao}`,
                  e.maquina && `Máquina ${e.maquina}`,
                ]
                  .filter(Boolean)
                  .join(' · ') || ' '}
              </span>
              <span className="text-xs text-muted-foreground break-words">
                Entrada: {formatarDataHora(e.entradaEm)}. {e.entregouPor} entregou, {e.recebidoPor}{' '}
                recebeu.
              </span>
              {e.saidaEm ? (
                <span className="text-xs text-muted-foreground break-words">
                  Saída: {formatarDataHora(e.saidaEm)}. {e.devolvidoPor} devolveu a {e.devolvidoA}.
                  Motivo: {e.motivoDaSaida}
                </span>
              ) : (
                podeRegistrar && (
                  <span>
                    <Button variante="secundario" tamanho="pequeno" onClick={() => setSaindo(e)}>
                      Registrar saída
                    </Button>
                  </span>
                )
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialogo
        aberto={entrando}
        aoFechar={() => setEntrando(false)}
        titulo="Registrar entrada de equipamento"
      >
        <FormEntrada chamadoId={chamadoId} aoConcluir={() => setEntrando(false)} />
      </Dialogo>
      <Dialogo
        aberto={saindo !== null}
        aoFechar={() => setSaindo(null)}
        titulo="Registrar saída de equipamento"
      >
        {saindo && (
          <FormSaida
            chamadoId={chamadoId}
            equipamento={saindo}
            aoConcluir={() => setSaindo(null)}
          />
        )}
      </Dialogo>
    </section>
  );
}

function FormEntrada({ chamadoId, aoConcluir }: { chamadoId: string; aoConcluir: () => void }) {
  const [descricao, setDescricao] = useState('');
  const [entreguePor, setEntreguePor] = useState('');
  const [identificacao, setIdentificacao] = useState('');
  const envio = useEnvio(
    (corpo: unknown) => api(`/api/chamados/${chamadoId}/equipamentos`, { corpo }),
    [['equipamentos', chamadoId], ['painel-gestor']],
    aoConcluir,
  );
  const corpo = {
    descricao,
    entreguePor,
    ...(identificacao.trim() ? { identificacao } : {}),
  };
  const pronto = registrarEntradaSchema.safeParse(corpo).success;
  function enviar(e: FormEvent) {
    e.preventDefault();
    if (pronto && !envio.isPending) envio.mutate(corpo);
  }
  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <Campo
        rotulo="O que é o equipamento"
        placeholder="Ex.: Notebook Dell, sem carregador"
        value={descricao}
        onChange={(e) => setDescricao(e.target.value)}
        maxLength={200}
        erro={envio.campos.descricao}
        autoFocus
      />
      <Campo
        rotulo="Quem entregou (nome da pessoa do cliente)"
        value={entreguePor}
        onChange={(e) => setEntreguePor(e.target.value)}
        maxLength={80}
        erro={envio.campos.entreguePor}
      />
      <Campo
        rotulo="Número de série ou patrimônio (opcional)"
        value={identificacao}
        onChange={(e) => setIdentificacao(e.target.value)}
        maxLength={60}
      />
      {envio.erroGeral && <Alerta tipo="erro">{textoDoErro(envio.erroGeral)}</Alerta>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variante="secundario" onClick={aoConcluir}>
          Cancelar
        </Button>
        <Button type="submit" carregando={envio.isPending} disabled={!pronto}>
          Registrar entrada
        </Button>
      </div>
    </form>
  );
}

function FormSaida({
  chamadoId,
  equipamento,
  aoConcluir,
}: {
  chamadoId: string;
  equipamento: EquipamentoDoChamado;
  aoConcluir: () => void;
}) {
  const [devolvidoA, setDevolvidoA] = useState(equipamento.entregouPor);
  const [motivo, setMotivo] = useState('');
  const envio = useEnvio(
    (corpo: unknown) => api(`/api/equipamentos/${equipamento.id}/saida`, { corpo }),
    [['equipamentos', chamadoId], ['painel-gestor']],
    aoConcluir,
  );
  const corpo = { devolvidoA, motivo };
  const pronto = registrarSaidaSchema.safeParse(corpo).success;
  function enviar(e: FormEvent) {
    e.preventDefault();
    if (pronto && !envio.isPending) envio.mutate(corpo);
  }
  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <p className="break-words">
        <strong>{equipamento.descricao}</strong> volta para o cliente.
      </p>
      <Campo
        rotulo="Quem recebeu de volta"
        value={devolvidoA}
        onChange={(e) => setDevolvidoA(e.target.value)}
        maxLength={80}
        erro={envio.campos.devolvidoA}
      />
      <Campo
        rotulo="Motivo da saída"
        placeholder="Ex.: Consertado, devolvido ao cliente"
        value={motivo}
        onChange={(e) => setMotivo(e.target.value)}
        maxLength={300}
        erro={envio.campos.motivo}
        autoFocus
      />
      {envio.erroGeral && <Alerta tipo="erro">{textoDoErro(envio.erroGeral)}</Alerta>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variante="secundario" onClick={aoConcluir}>
          Cancelar
        </Button>
        <Button type="submit" carregando={envio.isPending} disabled={!pronto}>
          Registrar saída
        </Button>
      </div>
    </form>
  );
}
