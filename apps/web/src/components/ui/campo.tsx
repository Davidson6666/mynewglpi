import { Eye, EyeOff } from 'lucide-react';
import type React from 'react';
import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const classeInput =
  'w-full min-w-0 rounded-control border border-border bg-background px-3 min-h-11 sm:min-h-9 placeholder:text-muted-foreground aria-[invalid=true]:border-destructive';

interface CampoProps extends InputHTMLAttributes<HTMLInputElement> {
  rotulo: string;
  erro?: string | undefined;
  ajuda?: ReactNode;
}

/** Label + input + help/error text, wired with ids for assistive technology. */
export function Campo({ rotulo, erro, ajuda, id, className, type, ...props }: CampoProps) {
  const gerado = useId();
  const idInput = id ?? gerado;
  const idAjuda = `${idInput}-ajuda`;
  const idErro = `${idInput}-erro`;
  const [visivel, setVisivel] = useState(false);
  const senha = type === 'password';
  const descritores = [ajuda ? idAjuda : null, erro ? idErro : null].filter(Boolean).join(' ');

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={idInput} className="font-medium">
        {rotulo}
      </label>
      <div className="relative">
        <input
          id={idInput}
          type={senha && visivel ? 'text' : type}
          className={cn(classeInput, senha && 'pr-11')}
          aria-invalid={erro ? true : undefined}
          aria-describedby={descritores || undefined}
          {...props}
        />
        {senha && (
          <button
            type="button"
            onClick={() => setVisivel((v) => !v)}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground"
            aria-label={visivel ? 'Ocultar senha' : 'Mostrar senha'}
            aria-pressed={visivel}
          >
            {visivel ? (
              <EyeOff className="size-4" aria-hidden />
            ) : (
              <Eye className="size-4" aria-hidden />
            )}
          </button>
        )}
      </div>
      {ajuda && (
        <p id={idAjuda} className="text-xs text-muted-foreground">
          {ajuda}
        </p>
      )}
      {erro && (
        <p id={idErro} className="text-xs text-destructive">
          {erro}
        </p>
      )}
    </div>
  );
}

interface SelecaoProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  rotulo: string;
  erro?: string | undefined;
  children: ReactNode;
}

export function Selecao({ rotulo, erro, id, className, children, ...props }: SelecaoProps) {
  const gerado = useId();
  const idCampo = id ?? gerado;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={idCampo} className="font-medium">
        {rotulo}
      </label>
      <select
        id={idCampo}
        className={classeInput}
        aria-invalid={erro ? true : undefined}
        aria-describedby={erro ? `${idCampo}-erro` : undefined}
        {...props}
      >
        {children}
      </select>
      {erro && (
        <p id={`${idCampo}-erro`} className="text-xs text-destructive">
          {erro}
        </p>
      )}
    </div>
  );
}

interface AreaTextoProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  rotulo: string;
  erro?: string | undefined;
  ajuda?: ReactNode;
}

export function AreaTexto({ rotulo, erro, ajuda, id, className, ...props }: AreaTextoProps) {
  const gerado = useId();
  const idCampo = id ?? gerado;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={idCampo} className="font-medium">
        {rotulo}
      </label>
      <textarea
        id={idCampo}
        rows={3}
        className={cn(classeInput, 'py-2')}
        aria-invalid={erro ? true : undefined}
        aria-describedby={
          [ajuda ? `${idCampo}-ajuda` : null, erro ? `${idCampo}-erro` : null]
            .filter(Boolean)
            .join(' ') || undefined
        }
        {...props}
      />
      {ajuda && (
        <p id={`${idCampo}-ajuda`} className="text-xs text-muted-foreground">
          {ajuda}
        </p>
      )}
      {erro && (
        <p id={`${idCampo}-erro`} className="text-xs text-destructive">
          {erro}
        </p>
      )}
    </div>
  );
}
