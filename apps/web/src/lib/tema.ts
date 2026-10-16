// Color scheme preference: 'system' (no stored value), 'light' or 'dark'.
// Stored per device in localStorage and mirrored in <meta name="color-scheme">;
// CSS maps the meta back to the color-scheme property (see index.css).
export type Tema = 'system' | 'light' | 'dark';

const CHAVE = 'color-scheme';

export function lerTema(): Tema {
  try {
    const v = localStorage.getItem(CHAVE);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function aplicarTema(tema: Tema): void {
  try {
    if (tema === 'system') localStorage.removeItem(CHAVE);
    else localStorage.setItem(CHAVE, tema);
  } catch {
    // Storage blocked: the theme still applies for this page view.
  }
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) meta.content = tema === 'system' ? 'light dark' : tema;
}

/** Keeps tabs in sync when the preference changes in another tab. */
export function ouvirTemaDeOutrasAbas(aoMudar: (t: Tema) => void): () => void {
  const f = (e: StorageEvent) => {
    if (e.key === CHAVE) {
      const t = lerTema();
      aplicarTema(t);
      aoMudar(t);
    }
  };
  window.addEventListener('storage', f);
  return () => window.removeEventListener('storage', f);
}
