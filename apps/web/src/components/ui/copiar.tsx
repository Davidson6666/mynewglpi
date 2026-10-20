import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { Button } from './button';

/** A value with a "Copiar" button; if the browser refuses, it says to copy by hand. */
export function Copiar({
  valor,
  rotulo,
  mono,
  grande,
}: {
  valor: string;
  rotulo: string;
  mono?: boolean;
  grande?: boolean;
}) {
  const [copiado, setCopiado] = useState(false);
  const [falhou, setFalhou] = useState(false);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(valor);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      setFalhou(true);
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span
        className={[mono ? 'font-mono' : '', grande ? 'text-xl font-semibold tracking-wider' : '']
          .filter(Boolean)
          .join(' ')}
      >
        {valor}
      </span>
      <Button
        variante="secundario"
        tamanho="pequeno"
        onClick={() => void copiar()}
        aria-label={rotulo}
      >
        {copiado ? (
          <Check className="size-4" aria-hidden />
        ) : (
          <Copy className="size-4" aria-hidden />
        )}
        {copiado ? 'Copiado' : 'Copiar'}
      </Button>
      {falhou && (
        <span className="text-xs text-destructive">
          Não foi possível copiar. Selecione e copie manualmente.
        </span>
      )}
    </span>
  );
}
