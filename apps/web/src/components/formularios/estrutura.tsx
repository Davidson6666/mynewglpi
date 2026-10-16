import { ROTULO_TIPO_CONTRATO, TIPOS_CONTRATO } from '@glpi/shared';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo, Selecao } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { api, ErroDaApi, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { ClienteDetalhe, Contrato, Setor, Unidade } from '@/lib/tipos';
import { valoresDoFormulario } from '@/lib/utils';

// Small forms of the customer record: units, sectors, contracts, customer-user units,
// and a generic deactivate/reactivate button.

export function FormUnidade({
  clienteId,
  unidade,
  aoConcluir,
}: {
  clienteId: string;
  unidade?: Unidade;
  aoConcluir: () => void;
}) {
  const envio = useEnvio(
    (corpo: Record<string, string | null>) =>
      unidade
        ? api(`/api/unidades/${unidade.id}`, { metodo: 'PATCH', corpo })
        : api(`/api/clientes/${clienteId}/unidades`, { corpo }),
    [['cliente', clienteId]],
    aoConcluir,
  );
  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        envio.mutate(valoresDoFormulario(e.currentTarget));
      }}
      className="flex flex-col gap-4"
    >
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <Campo
        rotulo="Nome"
        name="nome"
        defaultValue={unidade?.nome}
        required
        placeholder="Matriz"
        erro={envio.campos.nome}
      />
      <Campo
        rotulo="Endereço"
        name="endereco"
        defaultValue={unidade?.endereco ?? ''}
        autoComplete="off"
      />
      <Campo
        rotulo="Responsável no local"
        name="responsavelLocal"
        defaultValue={unidade?.responsavelLocal ?? ''}
        autoComplete="off"
      />
      <Button type="submit" carregando={envio.isPending} className="self-start">
        {unidade ? 'Salvar alterações' : 'Cadastrar unidade'}
      </Button>
    </form>
  );
}

export function FormSetor({
  clienteId,
  unidadeId,
  setor,
  aoConcluir,
}: {
  clienteId: string;
  unidadeId: string;
  setor?: Setor;
  aoConcluir: () => void;
}) {
  const envio = useEnvio(
    (corpo: Record<string, string | null>) =>
      setor
        ? api(`/api/setores/${setor.id}`, { metodo: 'PATCH', corpo })
        : api(`/api/unidades/${unidadeId}/setores`, { corpo }),
    [['cliente', clienteId]],
    aoConcluir,
  );
  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        envio.mutate(valoresDoFormulario(e.currentTarget));
      }}
      className="flex flex-col gap-4"
    >
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <Campo
        rotulo="Nome do setor"
        name="nome"
        defaultValue={setor?.nome}
        required
        placeholder="Financeiro"
        erro={envio.campos.nome}
      />
      <Button type="submit" carregando={envio.isPending} className="self-start">
        {setor ? 'Salvar alterações' : 'Cadastrar setor'}
      </Button>
    </form>
  );
}

export function FormContrato({
  clienteId,
  contrato,
  aoConcluir,
}: {
  clienteId: string;
  contrato?: Contrato;
  aoConcluir: () => void;
}) {
  const envio = useEnvio(
    (corpo: Record<string, string | null>) =>
      contrato
        ? api(`/api/contratos/${contrato.id}`, { metodo: 'PATCH', corpo })
        : api(`/api/clientes/${clienteId}/contratos`, { corpo }),
    [['cliente', clienteId]],
    aoConcluir,
  );
  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        envio.mutate(valoresDoFormulario(e.currentTarget));
      }}
      className="flex flex-col gap-4"
    >
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <Selecao
        rotulo="Tipo"
        name="tipo"
        required
        defaultValue={contrato?.tipo ?? ''}
        erro={envio.campos.tipo}
      >
        <option value="" disabled>
          Escolha o tipo
        </option>
        {TIPOS_CONTRATO.map((t) => (
          <option key={t} value={t}>
            {ROTULO_TIPO_CONTRATO[t]}
          </option>
        ))}
      </Selecao>
      <Campo
        rotulo="Horas incluídas"
        name="horasIncluidas"
        type="number"
        min={0}
        step="0.5"
        inputMode="decimal"
        defaultValue={contrato?.horasIncluidas ?? ''}
        erro={envio.campos.horasIncluidas}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo
          rotulo="Início"
          name="inicio"
          type="date"
          required
          defaultValue={contrato?.inicio}
          erro={envio.campos.inicio}
        />
        <Campo
          rotulo="Fim"
          name="fim"
          type="date"
          defaultValue={contrato?.fim ?? ''}
          erro={envio.campos.fim}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Nesta etapa o contrato é só cadastro. Saldo de horas e cobrança vêm depois.
      </p>
      <Button type="submit" carregando={envio.isPending} className="self-start">
        {contrato ? 'Salvar alterações' : 'Cadastrar contrato'}
      </Button>
    </form>
  );
}

/** Units a customer user may see. Set by the team, never by the customer. */
export function FormUnidadesUsuario({
  cliente,
  usuario,
  aoConcluir,
}: {
  cliente: ClienteDetalhe;
  usuario: ClienteDetalhe['usuariosCliente'][number];
  aoConcluir: () => void;
}) {
  const [marcadas, setMarcadas] = useState<string[]>(usuario.unidadeIds);
  const envio = useEnvio(
    (corpo: { clienteId: string; unidadeIds: string[] }) =>
      api(`/api/usuarios-cliente/${usuario.id}/unidades`, { metodo: 'PUT', corpo }),
    [['cliente', cliente.id]],
    aoConcluir,
  );
  const unidades = cliente.unidades.filter((u) => u.ativo || usuario.unidadeIds.includes(u.id));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        envio.mutate({ clienteId: cliente.id, unidadeIds: marcadas });
      }}
      className="flex flex-col gap-4"
    >
      <p className="text-muted-foreground">
        {usuario.nome} verá só as máquinas das unidades marcadas. Sem unidade marcada, não vê
        nenhuma máquina.
      </p>
      {envio.error && <Alerta tipo="erro">{mensagemDeErro(envio.error)}</Alerta>}
      <fieldset className="flex flex-col gap-1">
        <legend className="sr-only">Unidades permitidas</legend>
        {unidades.map((u) => (
          <label key={u.id} className="flex min-h-9 items-center gap-2">
            <input
              type="checkbox"
              checked={marcadas.includes(u.id)}
              onChange={(e) =>
                setMarcadas((m) => (e.target.checked ? [...m, u.id] : m.filter((x) => x !== u.id)))
              }
            />
            {u.nome}
          </label>
        ))}
      </fieldset>
      <Button type="submit" carregando={envio.isPending} className="self-start">
        Salvar unidades
      </Button>
    </form>
  );
}

/** Deactivate/reactivate with confirmation; shows the machines blocking a deactivation. */
export function BotaoAtivo({
  url,
  ativo,
  nome,
  aviso,
  atualizar,
  tamanho = 'pequeno',
}: {
  url: string;
  ativo: boolean;
  nome: string;
  aviso?: ReactNode;
  atualizar: unknown[][];
  tamanho?: 'pequeno' | 'normal';
}) {
  const [aberto, setAberto] = useState(false);
  const envio = useEnvio(
    () => api(`${url}/${ativo ? 'desativar' : 'reativar'}`, { metodo: 'POST', corpo: {} }),
    atualizar,
    () => setAberto(false),
  );
  const bloqueio =
    envio.error instanceof ErroDaApi
      ? (envio.error.dados as { maquinas?: { id: string; nome: string }[] })
      : undefined;
  return (
    <>
      <Button
        variante={ativo ? 'fantasma' : 'secundario'}
        tamanho={tamanho}
        onClick={() => {
          envio.reset();
          setAberto(true);
        }}
      >
        {ativo ? 'Desativar' : 'Reativar'}
      </Button>
      <Dialogo
        aberto={aberto}
        aoFechar={() => setAberto(false)}
        titulo={`${ativo ? 'Desativar' : 'Reativar'} ${nome}?`}
      >
        {aviso && <div className="mb-4">{aviso}</div>}
        {envio.error && (
          <Alerta tipo="erro" className="mb-4">
            <p>{mensagemDeErro(envio.error)}</p>
            {bloqueio?.maquinas && (
              <ul className="mt-2 list-disc pl-5">
                {bloqueio.maquinas.map((m) => (
                  <li key={m.id}>
                    <Link to={`/maquinas/${m.id}`}>{m.nome}</Link>
                  </li>
                ))}
              </ul>
            )}
          </Alerta>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variante="secundario" onClick={() => setAberto(false)}>
            Cancelar
          </Button>
          <Button
            variante={ativo ? 'destrutivo' : 'primario'}
            carregando={envio.isPending}
            onClick={() => envio.mutate(undefined)}
          >
            {ativo ? 'Desativar' : 'Reativar'}
          </Button>
        </div>
      </Dialogo>
    </>
  );
}
