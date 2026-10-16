import { cn } from '@/lib/utils';

// The PNG logo has dark "TEC" lettering, so it sits on a white plate in dark mode
// until a light/negative version exists (pending in docs/design.md).
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex rounded-control bg-white px-1.5 py-1', className)}>
      <img
        src="/logo-cybertec.png"
        alt="Cybertec Soluções em Informática"
        className="h-full w-auto"
      />
    </span>
  );
}
