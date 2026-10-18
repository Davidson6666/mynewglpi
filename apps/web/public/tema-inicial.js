// Applies the stored color scheme before the first paint (avoids a flash). Nothing else here.
// It is a separate file, not an inline script, so the Content-Security-Policy of the front can say
// script-src 'self' without any exception (docs/etapa-4.md, step 14).
try {
  document.querySelector('meta[name="color-scheme"]').content =
    localStorage.getItem('color-scheme') ?? 'light dark';
} catch (e) {
  // The default (light and dark) stays.
}
