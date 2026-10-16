import { useNavigate } from 'react-router';
import { useState, type FormEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AreaTexto, Campo } from '@/components/ui/campo';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { ClienteDetalhe } from '@/lib/tipos';
import { mascaraCnpj, valoresDoFormulario } from '@/lib/utils';

/** Create (no `cliente`) or edit a customer. */
export function FormCliente({
  cliente,
  aoConcluir,
}: {
  cliente?: ClienteDetalhe;
  aoConcluir: () => void;
}) {
  const navegar = useNavigate();
  const [cnpj, setCnpj] = useState(mascaraCnpj(cliente?.cnpj ?? ''));
  const envio = useEnvio(
    (corpo: Record<string, string | null>) =>
      cliente
        ? api(`/api/clientes/${cliente.id}`, { metodo: 'PATCH', corpo })
        : api<{ id: string }>('/api/clientes', { corpo }).then((r) => {
            void navegar(`/clientes/${r.id}`);
            return r;
          }),
    [['clientes'], ['cliente', cliente?.id]],
    aoConcluir,
  );

  const enviar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    envio.mutate(valoresDoFormulario(e.currentTarget));
  };

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      <Campo
        rotulo="Código do cliente"
        name="codigoCliente"
        defaultValue={cliente?.codigoCliente}
        required
        maxLength={20}
        autoCapitalize="characters"
        spellCheck={false}
        className="font-mono"
        ajuda="Definido pela loja. É a chave usada nas planilhas de importação."
        erro={envio.campos.codigoCliente}
      />
      <Campo
        rotulo="Razão social ou nome"
        name="razaoSocial"
        defaultValue={cliente?.razaoSocial}
        required
        erro={envio.campos.razaoSocial}
      />
      <Campo
        rotulo="Nome fantasia"
        name="nomeFantasia"
        defaultValue={cliente?.nomeFantasia ?? ''}
      />
      <Campo
        rotulo="CNPJ"
        name="cnpj"
        inputMode="numeric"
        placeholder="00.000.000/0000-00"
        value={cnpj}
        onChange={(e) => setCnpj(mascaraCnpj(e.target.value))}
        erro={envio.campos.cnpj}
      />
      <Campo
        rotulo="Endereço"
        name="endereco"
        defaultValue={cliente?.endereco ?? ''}
        autoComplete="off"
      />
      <AreaTexto
        rotulo="Observações internas"
        name="observacoesInternas"
        defaultValue={cliente?.observacoesInternas ?? ''}
        ajuda="Visíveis só para a equipe. Não anote senhas aqui."
      />
      <Button type="submit" carregando={envio.isPending} className="self-start">
        {cliente ? 'Salvar alterações' : 'Cadastrar cliente'}
      </Button>
    </form>
  );
}
