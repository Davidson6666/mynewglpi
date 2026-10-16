import type { ReactNode } from 'react';
import { Vazio } from '@/components/ui/estados';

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

export function Fila() {
  return (
    <>
      <Cabecalho titulo="Fila de chamados" />
      <Vazio titulo="Nenhum chamado na fila">
        A fila de atendimento chega na etapa de chamados.
      </Vazio>
    </>
  );
}

export function Painel() {
  return (
    <>
      <Cabecalho titulo="Painel" />
      <Vazio titulo="Painel em construção">
        Os indicadores da equipe chegam numa etapa futura.
      </Vazio>
    </>
  );
}

export function MeusChamados() {
  return (
    <>
      <Cabecalho titulo="Meus chamados" />
      <Vazio titulo="Você ainda não tem chamados">
        Em breve você poderá abrir e acompanhar seus chamados por aqui.
      </Vazio>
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
