import type { QrDaMaquina } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Copiar } from '@/components/ui/copiar';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { desenharQr } from '@/lib/qr-svg';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import { formatarDataHora } from '@/lib/utils';

/** The drawn code. It encodes `texto` and nothing else; the label around it never names the machine or the customer. */
function Desenho({ texto }: { texto: string }) {
  const { lado, caminho } = useMemo(() => desenharQr(texto), [texto]);
  return (
    <svg
      viewBox={`0 0 ${lado} ${lado}`}
      role="img"
      aria-label="Desenho do QR code"
      shapeRendering="crispEdges"
      className="h-auto w-full max-w-56 rounded-md bg-white"
    >
      <rect width={lado} height={lado} fill="#fff" />
      <path d={caminho} fill="#000" />
    </svg>
  );
}

/**
 * The QR code of a machine (stage 6, D7): the label to stick on the equipment. The code carries only an address with a random code (no
 * name, customer, network address or serial), and scanning it asks for the login first. Making a new code stops the printed one, so it
 * asks before.
 */
export function QrDaMaquinaTela({ maquinaId }: { maquinaId: string }) {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'editar_maquinas', 'cadastrar_maquinas') : false;
  const chave = ['qr-da-maquina', maquinaId];
  const q = useQuery({
    queryKey: chave,
    queryFn: () => api<QrDaMaquina | null>(`/api/maquinas/${maquinaId}/qr`),
  });
  const [confirmando, setConfirmando] = useState(false);
  const gerar = useEnvio(
    () => api<QrDaMaquina>(`/api/maquinas/${maquinaId}/qr`, { metodo: 'POST', corpo: {} }),
    [chave, ['historico', maquinaId]],
    () => setConfirmando(false),
  );
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const atual = q.data;
  return (
    <section aria-label="Endereço e código do QR" className="flex flex-col gap-3">
      {gerar.erroGeral && <Alerta tipo="erro">{mensagemDeErro(gerar.erroGeral)}</Alerta>}
      {atual ? (
        <>
          <p className="text-sm text-muted-foreground">
            O código leva a esta ficha, depois que a pessoa entra no sistema. Quem não pode ver a
            máquina recebe &quot;não encontrado&quot;. O endereço abaixo é tudo o que o código
            carrega.
          </p>
          <div className="etiqueta-qr flex flex-col items-start gap-1">
            <Desenho texto={atual.url} />
            <p className="hidden text-sm font-medium print:block">
              Cybertec Informática: escaneie para abrir a ficha
            </p>
          </div>
          <p className="text-sm break-all">
            <Copiar valor={atual.url} rotulo="Copiar o endereço do QR code" mono />
          </p>
          <p className="text-xs text-muted-foreground">
            Versão {atual.versao}, gerada em {formatarDataHora(atual.geradoEm)}.
          </p>
          <p className="flex flex-wrap gap-2">
            <Button variante="secundario" tamanho="pequeno" onClick={() => window.print()}>
              Imprimir etiqueta
            </Button>
            {pode && (
              <Button variante="secundario" tamanho="pequeno" onClick={() => setConfirmando(true)}>
                Gerar um código novo
              </Button>
            )}
          </p>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Esta máquina ainda não tem QR code. Gere um para colar no equipamento.
          </p>
          {pode && (
            <p>
              <Button carregando={gerar.isPending} onClick={() => gerar.mutate(undefined)}>
                Gerar QR code
              </Button>
            </p>
          )}
        </>
      )}
      <Dialogo
        aberto={confirmando}
        aoFechar={() => setConfirmando(false)}
        titulo="Gerar um código novo?"
      >
        <p className="mb-4">
          O código que já está colado no equipamento <strong>deixa de funcionar na hora</strong> e
          fica registrado na auditoria. Só faça isso se o código foi exposto ou se vai trocar a
          etiqueta.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variante="secundario" onClick={() => setConfirmando(false)}>
            Cancelar
          </Button>
          <Button
            variante="destrutivo"
            carregando={gerar.isPending}
            onClick={() => gerar.mutate(undefined)}
          >
            Gerar código novo
          </Button>
        </div>
      </Dialogo>
    </section>
  );
}
