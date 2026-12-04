import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';
import { Spinner } from './spinner';

// shadcn/ui-style button. One accent (charcoal) for primary actions only (docs/design.md).
export const variantes = cva(
  'inline-flex items-center justify-center gap-2 rounded-control font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 min-h-11 sm:min-h-9 px-4 cursor-pointer',
  {
    variants: {
      variante: {
        primario: 'bg-accent text-accent-foreground hover:bg-accent-hover',
        secundario: 'border border-border bg-background hover:bg-surface',
        fantasma: 'hover:bg-surface',
        destrutivo:
          'border border-destructive text-destructive bg-background hover:bg-destructive-surface',
      },
      tamanho: {
        normal: '',
        pequeno: 'min-h-9 sm:min-h-8 px-3 text-xs',
        icone: 'px-0 w-11 sm:w-9',
      },
    },
    defaultVariants: { variante: 'primario', tamanho: 'normal' },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof variantes> {
  carregando?: boolean;
}

export function Button({
  className,
  variante,
  tamanho,
  carregando,
  disabled,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      className={cn(variantes({ variante, tamanho }), className)}
      disabled={disabled || carregando}
      aria-busy={carregando || undefined}
      {...props}
    >
      {carregando && <Spinner />}
      {children}
    </button>
  );
}
