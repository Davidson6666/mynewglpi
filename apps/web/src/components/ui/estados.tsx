import type { ReactNode } from 'react';
import { Alerta } from './alerta';
import { Button } from './button';
import { Spinner } from './spinner';

// Loading, error and empty states, required on every screen (docs/etapa-1.md).

export function Carregando({ texto = 'Carregando…' }: { texto?: string }) {
  return (
    <div role="status" className="flex items-center gap-2 py-8 text-muted-foreground">
      <Spinner />
      {texto}
    </div>
  );
}

export function ErroAoCarregar({
  mensagem,
  tentarDeNovo,
}: {
  mensagem: string;
  tentarDeNovo?: () => void;
}) {
  return (
    <Alerta tipo="erro" className="my-4">
      <p>{mensagem}</p>
      {tentarDeNovo && (
        <Button variante="secundario" tamanho="pequeno" className="mt-2" onClick={tentarDeNovo}>
          Tentar de novo
        </Button>
      )}
    </Alerta>
  );
}

export function Vazio({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div className="rounded-card border border-dashed border-border px-4 py-10 text-center">
      <p className="font-medium">{titulo}</p>
      {children && <div className="mt-1 text-muted-foreground">{children}</div>}
    </div>
  );
}
