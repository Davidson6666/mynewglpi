import { useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import {
  assinarInstalacao,
  deveMostrarInstalacao,
  gastarEvento,
  guardarDispensa,
  lerDispensaAte,
  obterEstadoInstalacao,
} from '@/lib/instalacao';

/**
 * Install offer, shown only after login (inside Casca). On a phone it sits just above the fixed
 * "Abrir chamado" bar (4.5 rem from the bottom, plus the safe area), so it never covers it; on a
 * wide screen it goes to the bottom right corner.
 */
export function BannerInstalacao() {
  const { evento, instalado } = useSyncExternalStore(
    assinarInstalacao,
    obterEstadoInstalacao,
    obterEstadoInstalacao,
  );
  const [dispensadoAte, setDispensadoAte] = useState<number | null>(lerDispensaAte);

  const mostrar = deveMostrarInstalacao({
    agora: new Date(),
    dispensadoAte,
    jaInstalado: instalado,
    temEvento: evento !== null,
  });
  if (!mostrar || !evento) return null;

  const instalar = async () => {
    // The browser allows one prompt per offer: the banner goes once it is used.
    gastarEvento();
    try {
      await evento.prompt();
      const escolha = await evento.userChoice;
      // The person said no to the browser's own prompt: no nagging for 30 days.
      if (escolha.outcome === 'dismissed') setDispensadoAte(guardarDispensa(new Date()));
    } catch {
      // The prompt could not open: the banner has already gone for this visit.
    }
  };

  return (
    <section
      aria-labelledby="banner-instalacao-titulo"
      className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 rounded-card border border-border bg-background p-4 shadow-lg sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-96"
    >
      <p id="banner-instalacao-titulo" className="mb-3 text-sm font-medium break-words">
        Instale o portal no seu aparelho para abrir mais rápido.
      </p>
      <div className="flex gap-2 sm:justify-end">
        <Button type="button" className="flex-1 sm:flex-none" onClick={() => void instalar()}>
          Instalar
        </Button>
        <Button
          type="button"
          variante="secundario"
          className="flex-1 sm:flex-none"
          onClick={() => setDispensadoAte(guardarDispensa(new Date()))}
        >
          Agora não
        </Button>
      </div>
    </section>
  );
}
