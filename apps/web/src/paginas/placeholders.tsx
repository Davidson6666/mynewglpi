import { PainelDoGestorTela } from '@/components/painel/gestor';
import type { ReactNode } from 'react';
import { MaquinasPendentes } from '@/components/implantacao/aprovacao';
import { CartaoSemContato, ResumoDasMaquinasDoPainel } from '@/components/painel/resumo-maquinas';
import { CartaoRetencaoInventario } from '@/components/painel/retencao-inventario';
import { CartaoSerialDivergente } from '@/components/painel/serial-divergente';
import { Vazio } from '@/components/ui/estados';
import { tem, useSessao } from '@/lib/sessao';

// Home views whose content arrives in later stages. They exist now so each profile lands
// on the right screen (criterion 12).

export function Cabecalho({ titulo, acoes }: { titulo: string; acoes?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-xl font-semibold">{titulo}</h1>
      {acoes}
    </div>
  );
}

export function Painel() {
  const { data: eu } = useSessao();
  const verMaquinas = eu ? tem(eu, 'ver_maquinas') : false;
  const verAuditoria = eu ? tem(eu, 'ver_auditoria') : false;
  return (
    <>
      <Cabecalho titulo="Painel" />
      {/* The tickets first (stage 6): the four numbers, the queue by risk, the load, the customers, the pauses and the last hour. */}
      <div className="mb-6">
        <PainelDoGestorTela />
      </div>
      {verMaquinas && (
        <div className="mb-4 flex flex-col gap-4">
          <ResumoDasMaquinasDoPainel />
          <MaquinasPendentes />
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {verMaquinas && <CartaoSemContato />}
        {verMaquinas && <CartaoSerialDivergente />}
        {verAuditoria && <CartaoRetencaoInventario />}
      </div>
    </>
  );
}

export function SemAcesso() {
  return (
    <>
      <Cabecalho titulo="Bem-vindo" />
      <Vazio titulo="Seu acesso ainda não tem telas liberadas">
        Peça ao administrador da Cybertec para revisar suas permissões.
      </Vazio>
    </>
  );
}
