import { Outlet } from 'react-router';
import { Logo } from './logo';

/** Layout for screens without a session: login, invitation, password recovery. */
export function TelaPublica() {
  return (
    <div className="flex min-h-dvh flex-col border-t-4 border-brand">
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col px-4 pt-10 pb-8 sm:pt-16">
        <Logo className="mb-8 h-12 self-center" />
        <Outlet />
      </main>
      <footer className="px-4 pb-6 text-center text-xs text-muted-foreground">
        Cybertec Soluções em Informática
      </footer>
    </div>
  );
}
