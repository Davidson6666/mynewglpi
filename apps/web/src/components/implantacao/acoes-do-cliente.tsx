import { ACOES_REMOTAS, ROTULO_ACAO_REMOTA } from '@glpi/shared';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/dialogo';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import type { ClienteDetalhe } from '@/lib/tipos';

/**
 * The switch of the remote actions for a customer (stage 5, step 8). Born OFF: the team turns it on only after the customer was
 * told that the support team can restart machines and clean printers by itself.
 */
export function AcoesRemotasDoCliente({ cliente }: { cliente: ClienteDetalhe }) {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'cadastrar_clientes') : false;
  const [confirmando, setConfirmando] = useState(false);
  const mudar = useEnvio(
    (ativas: boolean) =>
      api<{ ativas: boolean }>(`/api/clientes/${cliente.id}/acoes-remotas`, {
        metodo: 'PUT',
        corpo: { ativas },
      }),
    [['cliente', cliente.id]],
    () => setConfirmando(false),
  );
  if (!cliente.ativo) return null;
  const ligadas = cliente.acoesRemotasAtivas;

  return (
    <section
      className="rounded-card border border-border p-4"
      aria-labelledby="acoes-remotas-titulo"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="acoes-remotas-titulo" className="font-semibold">
          Ações remotas
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {ligadas ? 'Ligadas' : 'Desligadas'}
          </span>
        </h2>
        {pode && (
          <Button
            tamanho="pequeno"
            variante={ligadas ? 'secundario' : 'primario'}
            onClick={() => {
              mudar.reset();
              if (ligadas) mudar.mutate(false);
              else setConfirmando(true);
            }}
            carregando={mudar.isPending && ligadas}
          >
            {ligadas ? 'Desligar as ações remotas' : 'Ligar as ações remotas'}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Permite à equipe, nas máquinas deste cliente que estão online:{' '}
        {ACOES_REMOTAS.map((a) => ROTULO_ACAO_REMOTA[a].toLowerCase()).join('; ')}. Só funciona em
        máquinas com o agente 0.9.0 ou mais novo e com as ações ligadas nela também.
      </p>
      {mudar.erroGeral && !confirmando && (
        <p className="mt-2 text-destructive">{mensagemDeErro(mudar.erroGeral)}</p>
      )}

      <Dialogo
        aberto={confirmando}
        aoFechar={() => setConfirmando(false)}
        titulo="Ligar as ações remotas?"
      >
        <div className="flex flex-col gap-4">
          <p>
            A equipe de suporte vai poder reiniciar máquinas, limpar a fila de impressão, limpar
            arquivos temporários e renovar a rede dos computadores de{' '}
            <strong className="break-words">{cliente.razaoSocial}</strong>.
          </p>
          <Alerta tipo="aviso">
            Combine com o cliente antes, principalmente em hospitais e escritórios de advocacia: ele
            precisa saber que esses comandos existem. Cada ação fica registrada com quem pediu e
            quando.
          </Alerta>
          {mudar.erroGeral && <Alerta tipo="erro">{mensagemDeErro(mudar.erroGeral)}</Alerta>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variante="secundario" onClick={() => setConfirmando(false)}>
              Cancelar
            </Button>
            <Button carregando={mudar.isPending} onClick={() => mudar.mutate(true)}>
              Já avisei o cliente, ligar
            </Button>
          </div>
        </div>
      </Dialogo>
    </section>
  );
}
