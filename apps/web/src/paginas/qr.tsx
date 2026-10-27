import type { DestinoDoQr } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Carregando, Vazio } from '@/components/ui/estados';
import { api } from '@/lib/api';
import { Cabecalho } from './placeholders';

/**
 * Where a scanned QR code lands (stage 6, D7). This page is inside the signed-in part of the system, so a person who is not signed in
 * goes to the login first and comes back here. A machine the person may not see, an old code and a code that never existed look the same.
 */
export function IrParaMaquinaDoQr() {
  const { token } = useParams();
  const navegar = useNavigate();
  const q = useQuery({
    queryKey: ['qr', token],
    queryFn: () => api<DestinoDoQr>(`/api/qr/${token}`),
    enabled: Boolean(token),
    retry: false,
  });
  useEffect(() => {
    if (!q.data) return;
    navegar(
      q.data.area === 'portal'
        ? `/minhas-maquinas/${q.data.maquinaId}`
        : `/maquinas/${q.data.maquinaId}`,
      { replace: true },
    );
  }, [q.data, navegar]);
  if (q.isPending || q.data) return <Carregando />;
  return (
    <>
      <Cabecalho titulo="Máquina não encontrada" />
      <Vazio titulo="Este código não abre nenhuma máquina para a sua conta.">
        O código pode ter sido trocado, ou a máquina não é de uma empresa que a sua conta acompanha.
      </Vazio>
    </>
  );
}
