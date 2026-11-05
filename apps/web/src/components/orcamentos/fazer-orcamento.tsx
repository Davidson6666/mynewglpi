import { useNavigate } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';

/** "Fazer orçamento": makes a draft from the score suggestions of the machines and opens it. */
export function BotaoFazerOrcamento({
  clienteId,
  maquinaIds,
  tamanho,
}: {
  clienteId: string;
  maquinaIds: string[];
  tamanho?: 'pequeno';
}) {
  const navegar = useNavigate();
  const criar = useEnvio(
    () => api<{ id: string }>('/api/orcamentos', { corpo: { clienteId, maquinaIds } }),
    [['orcamentos', clienteId]],
  );
  return (
    <>
      <Button
        tamanho={tamanho}
        variante="secundario"
        carregando={criar.isPending}
        disabled={maquinaIds.length === 0}
        onClick={() =>
          criar.mutate(undefined, { onSuccess: (r) => void navegar(`/orcamentos/${r.id}`) })
        }
      >
        Fazer orçamento
      </Button>
      {criar.erroGeral && <Alerta tipo="erro">{mensagemDeErro(criar.erroGeral)}</Alerta>}
    </>
  );
}
