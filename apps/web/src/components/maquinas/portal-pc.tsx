import type { AcessoPcDaMaquina } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import { formatarDataHora } from '@/lib/utils';

/**
 * "Portal do computador" on the machine record (docs/acesso-pelo-pc.md): the shortcut "Abrir chamado" of this computer opens a portal
 * with no account and no password. Here the team sees whether it is on, when it was last used, and may switch it off (a lost machine, a
 * person who should not open tickets from it) and on again. Switching off ends the session at once.
 */
export function PortalDoComputador({ maquinaId }: { maquinaId: string }) {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'editar_maquinas') : false;
  const chave = ['acesso-pc', maquinaId];
  const q = useQuery({
    queryKey: chave,
    queryFn: () => api<AcessoPcDaMaquina>(`/api/maquinas/${maquinaId}/acesso-pc`),
  });
  const [confirmando, setConfirmando] = useState(false);
  const desligar = useEnvio(
    () => api(`/api/maquinas/${maquinaId}/acesso-pc/desligar`, { metodo: 'POST', corpo: {} }),
    [chave, ['historico', maquinaId]],
    () => setConfirmando(false),
  );
  const religar = useEnvio(
    () => api(`/api/maquinas/${maquinaId}/acesso-pc/religar`, { metodo: 'POST', corpo: {} }),
    [chave, ['historico', maquinaId]],
  );
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const a = q.data;
  const erro = desligar.erroGeral ?? religar.erroGeral;

  return (
    <section aria-label="Estado do portal do computador" className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        O atalho &quot;Abrir chamado Cybertec&quot; deste computador abre um portal sem conta e sem
        senha: a pessoa escolhe o nome e escreve o problema. Só este computador, e só os chamados
        dele.
      </p>
      {erro && <Alerta tipo="erro">{mensagemDeErro(erro)}</Alerta>}
      {!a.aprovada && (
        <Alerta tipo="info">
          Esta máquina ainda aguarda a sua aprovação: só depois dela o atalho passa a funcionar.
        </Alerta>
      )}
      {a.aprovada && !a.comAgente && (
        <Alerta tipo="aviso">
          Esta máquina não tem o agente instalado: sem ele nada mantém o atalho atualizado.
        </Alerta>
      )}
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-3">
        <div>
          <dt className="text-sm text-muted-foreground">Situação</dt>
          <dd className="font-medium">{a.ligado ? 'Ligado' : 'Desligado pela equipe'}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Último uso</dt>
          <dd className="font-medium">
            {a.ultimoAcessoEm ? formatarDataHora(a.ultimoAcessoEm) : 'Nunca foi aberto'}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Chamados abertos por ele</dt>
          <dd className="font-medium">{a.chamadosAbertos}</dd>
        </div>
      </dl>
      {!a.ligado && (
        <p className="text-sm">
          Desligado
          {a.desligadoPor ? ` por ${a.desligadoPor}` : ''}
          {a.desligadoEm ? ` em ${formatarDataHora(a.desligadoEm)}` : ''}. A pessoa que abrir o
          atalho não consegue entrar.
        </p>
      )}
      {pode && (
        <p>
          {a.ligado ? (
            <Button variante="secundario" tamanho="pequeno" onClick={() => setConfirmando(true)}>
              Desligar o acesso deste computador
            </Button>
          ) : (
            <Button
              variante="secundario"
              tamanho="pequeno"
              carregando={religar.isPending}
              onClick={() => religar.mutate(undefined)}
            >
              Religar o acesso deste computador
            </Button>
          )}
        </p>
      )}
      <Dialogo
        aberto={confirmando}
        aoFechar={() => setConfirmando(false)}
        titulo="Desligar o acesso deste computador?"
      >
        <p className="mb-4">
          Quem estiver com o portal aberto neste computador <strong>sai na hora</strong>, e o atalho
          deixa de funcionar até você religar. Os chamados já abertos continuam normalmente. Use
          quando o computador foi perdido, roubado ou emprestado a quem não deve abrir chamados por
          ele.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variante="secundario" onClick={() => setConfirmando(false)}>
            Cancelar
          </Button>
          <Button
            variante="destrutivo"
            carregando={desligar.isPending}
            onClick={() => desligar.mutate(undefined)}
          >
            Desligar o acesso
          </Button>
        </div>
      </Dialogo>
    </section>
  );
}
