// The web app manifest and its icons (step 12): what makes the portal installable.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const publico = (caminho: string) => new URL(`../../public/${caminho}`, import.meta.url);
const manifesto = JSON.parse(readFileSync(publico('manifest.webmanifest'), 'utf8')) as {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  lang: string;
  background_color: string;
  theme_color: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
};

/** Width and height from the PNG header (the IHDR chunk), without any package. */
function tamanhoDoPng(caminho: string): { largura: number; altura: number } {
  const b = readFileSync(publico(caminho));
  expect(b.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { largura: b.readUInt32BE(16), altura: b.readUInt32BE(20) };
}

describe('manifest', () => {
  it('is an installable standalone app in Brazilian Portuguese, starting at the home', () => {
    expect(manifesto).toMatchObject({
      name: 'Cybertec Chamados',
      short_name: 'Chamados',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      lang: 'pt-BR',
    });
    expect(manifesto.background_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifesto.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('has the 192 and 512 icons and a maskable one, and every file exists with its real size', () => {
    const porFinalidade = (f: string) => manifesto.icons.filter((i) => i.purpose === f);
    expect(
      porFinalidade('any')
        .map((i) => i.sizes)
        .sort(),
    ).toEqual(['192x192', '512x512']);
    expect(porFinalidade('maskable').map((i) => i.sizes)).toEqual(['512x512']);
    for (const icone of manifesto.icons) {
      expect(icone.type).toBe('image/png');
      const [l] = icone.sizes.split('x').map(Number);
      const { largura, altura } = tamanhoDoPng(icone.src.slice(1));
      expect([largura, altura], icone.src).toEqual([l, l]);
    }
  });

  it('carries no address of the API and nothing personal', () => {
    const texto = JSON.stringify(manifesto);
    expect(texto).not.toMatch(/\/api\/|token|session|@/i);
  });
});

describe('index.html', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  it('links the manifest, the theme colour and the touch icon', () => {
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain(`<meta name="theme-color" content="${manifesto.theme_color}" />`);
    expect(html).toMatch(/<link rel="apple-touch-icon" href="\/icons\/icon-192\.png" \/>/);
  });
});
