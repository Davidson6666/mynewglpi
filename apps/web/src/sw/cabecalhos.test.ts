// Security headers of the front (docs/etapa-4.md, step 14). Until a real host exists, THIS is the
// proof of the values: the single source, the two generated files (static-host `_headers` and an
// nginx snippet) and the page itself being compatible with the policy. The browser test
// (e2e/cabecalhos.spec.ts) checks that the production build, served with these headers, still works
// and that the policy is really enforced.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CABECALHOS_DE_SEGURANCA,
  DIRETIVAS_CSP,
  REGRAS_DE_CACHE,
  gerarArquivoHeaders,
  gerarConfiguracaoCaddy,
  gerarConfiguracaoNginx,
} from '../../seguranca/cabecalhos';

const ESPERADO = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy':
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), interest-cohort=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};

describe('the values (recorded here and in docs/etapa-4.md)', () => {
  it('are exactly these, header by header', () => {
    expect(CABECALHOS_DE_SEGURANCA).toEqual(ESPERADO);
  });

  it('the policy lets the service worker run (worker-src) and nothing from outside, with no unsafe-inline or unsafe-eval', () => {
    expect(DIRETIVAS_CSP).toContain("worker-src 'self'");
    expect(DIRETIVAS_CSP).toContain("script-src 'self'");
    expect(DIRETIVAS_CSP).toContain("default-src 'self'");
    expect(DIRETIVAS_CSP).toContain("frame-ancestors 'none'");
    expect(DIRETIVAS_CSP).toContain("object-src 'none'");
    expect(DIRETIVAS_CSP).toContain("base-uri 'none'");
    const politica = ESPERADO['Content-Security-Policy'];
    expect(politica).not.toMatch(/unsafe-inline|unsafe-eval|\*|https?:\/\/|ws:|wss:/);
    // Every directive appears once.
    const nomes = DIRETIVAS_CSP.map((d) => d.split(' ')[0]);
    expect(new Set(nomes).size).toBe(nomes.length);
  });

  it('HSTS lasts at least a year and covers subdomains', () => {
    const v = CABECALHOS_DE_SEGURANCA['Strict-Transport-Security']!;
    expect(Number(/max-age=(\d+)/.exec(v)?.[1])).toBeGreaterThanOrEqual(31_536_000);
    expect(v).toContain('includeSubDomains');
  });

  it('the files that change between versions are revalidated, only hashed assets are immutable', () => {
    const porCaminho = new Map(REGRAS_DE_CACHE.map((r) => [r.caminho, r.valor]));
    for (const c of ['/', '/index.html', '/sw.js', '/manifest.webmanifest', '/tema-inicial.js']) {
      expect(porCaminho.get(c), c).toBe('no-cache');
    }
    expect(porCaminho.get('/assets/*')).toBe('public, max-age=31536000, immutable');
    expect(
      REGRAS_DE_CACHE.filter((r) => r.valor.includes('immutable')).map((r) => r.caminho),
    ).toEqual(['/assets/*']);
  });
});

describe('the generated files carry every value', () => {
  it('_headers (static hosts): every security header under /*, and every cache rule', () => {
    const arquivo = gerarArquivoHeaders();
    const [, global] = arquivo.split('\n/*\n');
    for (const [nome, valor] of Object.entries(ESPERADO)) {
      expect(arquivo, nome).toContain(`  ${nome}: ${valor}\n`);
    }
    expect(global).toBeDefined();
    for (const r of REGRAS_DE_CACHE) {
      expect(arquivo).toContain(`\n${r.caminho}\n  Cache-Control: ${r.valor}\n`);
    }
  });

  it('nginx snippet: every header, with "always", also inside each location (add_header is not inherited)', () => {
    const conf = gerarConfiguracaoNginx();
    for (const [nome, valor] of Object.entries(ESPERADO)) {
      expect(conf, nome).toContain(`add_header ${nome} "${valor}" always;`);
      // once at the top and once per cache location
      expect(conf.split(`add_header ${nome} `).length - 1).toBe(1 + REGRAS_DE_CACHE.length);
    }
    expect(conf).toContain('location = /sw.js {');
    expect(conf).toContain('location ^~ /assets/ {');
    expect(conf).toContain(
      'add_header Cache-Control "public, max-age=31536000, immutable" always;',
    );
  });
  it('caddy snippet (the production server): the same headers and cache rules, from the same source', () => {
    const conf = gerarConfiguracaoCaddy();
    expect(conf).toContain('header {');
    for (const [nome, valor] of Object.entries(ESPERADO)) {
      expect(conf, nome).toContain(`  ${nome} "${valor}"`);
    }
    REGRAS_DE_CACHE.forEach((r, i) => {
      expect(conf).toContain(`@cache${i} path ${r.caminho}`);
      expect(conf).toContain(`header @cache${i} Cache-Control "${r.valor}"`);
    });
    // Nothing that would break the Caddy syntax: no unescaped double quote inside a value, no braces from the policy.
    expect(conf.match(/^ {2}[A-Za-z-]+ ".*"$/gm)?.length).toBe(Object.keys(ESPERADO).length);
  });
});

describe('the page is compatible with the policy (no inline script, handler or style)', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

  it('every script has a src (the theme script is a file) and nothing inline runs', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const [, atributos, corpo] of scripts) {
      expect(atributos, 'script without src').toMatch(/\bsrc="/);
      expect(corpo!.trim(), 'inline script body').toBe('');
    }
    expect(html).not.toMatch(/\son[a-z]+="/i);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle="/i);
  });

  it('the theme script exists and does only what it says', () => {
    const js = readFileSync(new URL('../../public/tema-inicial.js', import.meta.url), 'utf8');
    expect(js).toContain("localStorage.getItem('color-scheme')");
    expect(js).not.toMatch(/fetch\(|XMLHttpRequest|eval\(|import\(/);
  });
});
