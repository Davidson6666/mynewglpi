import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button } from './button';

/**
 * Modal built on the native <dialog> opened with showModal(): focus trapping, Esc and
 * platform close requests come from the browser.
 */
export function Dialogo({
  aberto,
  aoFechar,
  titulo,
  children,
}: {
  aberto: boolean;
  aoFechar: () => void;
  titulo: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const idTitulo = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (aberto && !d.open) d.showModal();
    if (!aberto && d.open) d.close();
  }, [aberto]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={idTitulo}
      onClose={aoFechar}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-card border border-border bg-background p-0 text-foreground shadow-lg backdrop:bg-black/50"
    >
      <div className="flex items-center justify-between gap-4 border-b border-border px-4 py-3">
        <h2 id={idTitulo} className="text-lg font-semibold">
          {titulo}
        </h2>
        <Button variante="fantasma" tamanho="icone" onClick={aoFechar} aria-label="Fechar">
          <X className="size-4" aria-hidden />
        </Button>
      </div>
      <div className="p-4">{aberto && children}</div>
    </dialog>
  );
}
