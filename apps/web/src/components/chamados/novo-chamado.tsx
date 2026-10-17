import { ROTULO_URGENCIA, URGENCIAS } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AreaTexto, Campo, Selecao } from '@/components/ui/campo';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { ClienteDetalhe, ClienteResumo, MaquinaResumo } from '@/lib/tipos';
import { valoresDoFormulario } from '@/lib/utils';

/** Opening by the team, on behalf of a customer (the portal comes in stage 4). */
export function NovoChamado({
  clienteId: clienteFixo,
  maquinaId,
  aoConcluir,
}: {
  clienteId?: string;
  maquinaId?: string;
  aoConcluir: () => void;
}) {
  const navegar = useNavigate();
  const [clienteId, setClienteId] = useState(clienteFixo ?? '');
  const [unidadeId, setUnidadeId] = useState('');
  const clientes = useQuery({
    queryKey: ['clientes', ''],
    queryFn: () => api<ClienteResumo[]>('/api/clientes'),
    enabled: !clienteFixo,
  });
  const cliente = useQuery({
    queryKey: ['cliente', clienteId],
    queryFn: () => api<ClienteDetalhe>(`/api/clientes/${clienteId}`),
    enabled: !!clienteId,
  });
  const maquinas = useQuery({
    queryKey: ['maquinas', clienteId, false],
    queryFn: () => api<MaquinaResumo[]>(`/api/maquinas?clienteId=${clienteId}`),
    enabled: !!clienteId,
  });

  const envio = useEnvio(
    (corpo: Record<string, string | null>) =>
      api<{ id: string }>('/api/chamados', { corpo }).then((r) => {
        void navegar(`/chamados/${r.id}`);
        return r;
      }),
    [['chamados']],
    aoConcluir,
  );

  const enviar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    envio.mutate({ ...valoresDoFormulario(e.currentTarget), clienteId });
  };

  const unidades = cliente.data?.unidades.filter((u) => u.ativo) ?? [];
  const setores = unidades.find((u) => u.id === unidadeId)?.setores.filter((s) => s.ativo) ?? [];

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      {!clienteFixo && (
        <Selecao
          rotulo="Cliente"
          required
          value={clienteId}
          onChange={(e) => {
            setClienteId(e.target.value);
            setUnidadeId('');
          }}
          erro={envio.campos.clienteId}
        >
          <option value="" disabled>
            {clientes.isPending ? 'Carregando…' : 'Escolha o cliente'}
          </option>
          {clientes.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome} ({c.codigoCliente})
            </option>
          ))}
        </Selecao>
      )}
      {clienteId && (
        <>
          <Selecao
            rotulo="Máquina"
            name="maquinaId"
            defaultValue={maquinaId ?? ''}
            key={`m-${clienteId}`}
          >
            <option value="">Sem máquina específica</option>
            {maquinas.data?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nome} · {m.unidade}
              </option>
            ))}
          </Selecao>
          {!maquinaId && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Selecao
                rotulo="Unidade"
                name="unidadeId"
                value={unidadeId}
                onChange={(e) => setUnidadeId(e.target.value)}
              >
                <option value="">Não informada</option>
                {unidades.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nome}
                  </option>
                ))}
              </Selecao>
              <Selecao
                rotulo="Setor"
                name="setorId"
                key={`s-${unidadeId}`}
                defaultValue=""
                disabled={!unidadeId}
              >
                <option value="">Não informado</option>
                {setores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nome}
                  </option>
                ))}
              </Selecao>
            </div>
          )}
        </>
      )}
      <Campo
        rotulo="Quem pediu"
        name="solicitanteNome"
        autoComplete="off"
        placeholder="Nome de quem abriu o pedido"
      />
      <Campo
        rotulo="Título"
        name="titulo"
        required
        maxLength={120}
        erro={envio.campos.titulo}
        placeholder="Ex.: Impressora não imprime"
      />
      <AreaTexto
        rotulo="Descrição"
        name="descricao"
        required
        rows={4}
        erro={envio.campos.descricao}
      />
      <Selecao
        rotulo="Urgência informada pelo cliente"
        name="urgenciaDeclarada"
        required
        defaultValue=""
        erro={envio.campos.urgenciaDeclarada}
      >
        <option value="" disabled>
          Escolha
        </option>
        {URGENCIAS.map((u) => (
          <option key={u} value={u}>
            {ROTULO_URGENCIA[u]}
          </option>
        ))}
      </Selecao>
      <Button
        type="submit"
        carregando={envio.isPending}
        disabled={!clienteId}
        className="self-start"
      >
        Abrir chamado
      </Button>
    </form>
  );
}
