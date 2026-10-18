// Security headers of the front (docs/etapa-4.md, step 14), in a real browser. The `pwa` project
// serves the PRODUCTION build with the same headers the host must send (vite preview, from
// seguranca/cabecalhos.ts). Proves three things: every kind of response carries the headers, the
// policy is really enforced (not only present), and the whole portal, the team screens and the
// service worker still work under it, with no violation. The VALUES are checked one by one in
// src/sw/cabecalhos.test.ts. Until a real host exists this is the "test in homologation".
import { expect, test, type Page } from '@playwright/test';
import {
  CABECALHOS_DE_SEGURANCA,
  gerarArquivoHeaders,
  gerarConfiguracaoNginx,
} from '../seguranca/cabecalhos';
import { entrarComo } from './apoio';

/** Every CSP violation the page reports or the console prints. */
async function vigiarViolacoes(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const w = window as unknown as { __violacoes: string[] };
    w.__violacoes = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      w.__violacoes.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  const doConsole: string[] = [];
  page.on('console', (m) => {
    if (
      /Content Security Policy|Refused to (load|execute|apply|connect|create|frame)/i.test(m.text())
    ) {
      doConsole.push(m.text());
    }
  });
  return async () => {
    const dosEventos = await page.evaluate(
      () => (window as unknown as { __violacoes?: string[] }).__violacoes ?? [],
    );
    return [...dosEventos, ...doConsole];
  };
}

test.describe('every response carries the headers', () => {
  test('the page, the script, the service worker, the manifest and a hashed file', async ({
    page,
    request,
  }) => {
    await page.goto('/emergencia');
    const asset = await page.evaluate(
      () => [...document.scripts].map((s) => s.src).find((s) => /\/assets\/.+\.js$/.test(s)) ?? '',
    );
    expect(asset, 'the build has a hashed script').not.toBe('');
    const alvos = [
      '/emergencia',
      '/entrar',
      '/',
      '/sw.js',
      '/manifest.webmanifest',
      '/tema-inicial.js',
      asset,
    ];
    for (const alvo of alvos) {
      const r = await request.get(alvo);
      expect(r.status(), alvo).toBe(200);
      const h = r.headers();
      for (const [nome, valor] of Object.entries(CABECALHOS_DE_SEGURANCA)) {
        expect(h[nome.toLowerCase()], `${alvo} ${nome}`).toBe(valor);
      }
    }
  });

  test('the files generated for the host are served and equal to the source', async ({
    request,
  }) => {
    const headers = await request.get('/_headers');
    expect(headers.status()).toBe(200);
    expect(await headers.text()).toBe(gerarArquivoHeaders());
    const nginx = await request.get('/cabecalhos.conf');
    expect(await nginx.text()).toBe(gerarConfiguracaoNginx());
  });

  test('the service worker never lists them (they are not files of the app)', async ({
    request,
  }) => {
    const sw = await (await request.get('/sw.js')).text();
    expect(sw).not.toContain('/_headers');
    expect(sw).not.toContain('cabecalhos.conf');
  });
});

test.describe('the policy is enforced, not only present', () => {
  test('an inline script, an eval and an external script are all blocked and reported', async ({
    page,
  }) => {
    const violacoes = await vigiarViolacoes(page);
    // A same-origin script file (allowed by script-src 'self') that tries to use eval: the eval
    // INSIDE a script of the page is what the policy forbids. (A page.evaluate would not do: it
    // runs through the debugger, which ignores the policy.)
    await page.route('**/sonda-eval.js', (rota) =>
      rota.fulfill({
        contentType: 'text/javascript',
        body: "try { new Function('return 1')(); window.__eval = 'ran'; } catch (e) { window.__eval = 'blocked'; }",
      }),
    );
    await page.goto('/emergencia');
    await expect(page.getByRole('heading', { name: 'Contato de emergência' })).toBeVisible();
    await page.evaluate(() => {
      const inline = document.createElement('script');
      inline.textContent = 'window.__inline = 1';
      document.head.appendChild(inline);
      const externo = document.createElement('script');
      externo.src = 'https://example.invalid/x.js';
      document.head.appendChild(externo);
      const sonda = document.createElement('script');
      sonda.src = '/sonda-eval.js';
      document.head.appendChild(sonda);
    });
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __eval?: string }).__eval ?? null))
      .toBe('blocked');
    const inline = await page.evaluate(
      () => (window as unknown as { __inline?: number }).__inline ?? null,
    );
    expect(inline).toBeNull();
    const lista = (await violacoes()).join(' | ');
    expect(lista).toMatch(/script-src/);
    // The three attempts were three reports: inline, eval and the foreign address.
    expect(lista.split('script-src').length - 1).toBeGreaterThanOrEqual(3);
    expect(lista).toContain('example.invalid');
  });

  test('the page cannot be put inside a frame (frame-ancestors)', async ({ page, request }) => {
    const h = (await request.get('/entrar')).headers();
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['x-frame-options']).toBe('DENY');
    await page.goto('/emergencia');
    // The API origin of the test is the same origin: a frame of the app inside the app is refused.
    const estado = await page.evaluate(async () => {
      const f = document.createElement('iframe');
      f.src = '/entrar';
      document.body.appendChild(f);
      await new Promise((resolve) => setTimeout(resolve, 800));
      let texto = 'unknown';
      try {
        texto = f.contentDocument?.body?.innerText ?? 'no document';
      } catch {
        texto = 'blocked';
      }
      return texto;
    });
    // A refused frame has no readable app inside (empty, blocked or an error page).
    expect(estado).not.toMatch(/Entrar|E-mail|Senha/);
  });
});

test.describe('everything still works under the policy, with zero violations', () => {
  test('the customer portal: login, tickets, form, machines, company, bell, my data, emergency, logout', async ({
    page,
  }) => {
    const violacoes = await vigiarViolacoes(page);
    await entrarComo(page, 'cliente');
    await expect(page.getByRole('heading', { name: 'Meus chamados' })).toBeVisible();
    await page.goto('/meus-chamados/todos');
    await page.getByText('Impressora da recepção não imprime').first().click();
    await expect(page.getByText('Impressora da recepção não imprime').first()).toBeVisible();
    await page.goto('/meus-chamados/novo');
    await expect(page.getByRole('heading', { level: 1, name: 'Abrir chamado' })).toBeVisible();
    await page.goto('/minhas-maquinas');
    await expect(page.getByRole('heading', { name: 'Minhas máquinas' })).toBeVisible();
    await page.goto('/minha-empresa');
    await expect(page.getByRole('heading', { name: 'Minha empresa' })).toBeVisible();
    await page.getByRole('button', { name: /^Avisos/ }).click();
    await expect(page.getByRole('heading', { name: 'Avisos', exact: true })).toBeVisible();
    await page.goto('/meus-dados');
    await expect(page.getByRole('heading', { name: 'Meus dados' })).toBeVisible();
    await page.goto('/emergencia');
    await expect(page.getByRole('heading', { name: 'Contato de emergência' })).toBeVisible();
    await page.goto('/meus-chamados');
    await page.locator('summary').filter({ hasText: 'Usuário Teste' }).click();
    await page.getByRole('button', { name: 'Sair' }).click();
    await expect(page).toHaveURL(/\/entrar/);
    expect(await violacoes()).toEqual([]);
  });

  test('the team screens: queue, ticket, customers, LGPD requests', async ({ page }) => {
    const violacoes = await vigiarViolacoes(page);
    await entrarComo(page, 'gestor');
    await page.goto('/fila');
    await expect(page.getByRole('heading', { name: 'Fila de chamados' })).toBeVisible();
    await page
      .getByRole('link', { name: /Impressora da recepção/ })
      .first()
      .click();
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await page.goto('/clientes');
    await expect(page.getByRole('heading', { name: 'Clientes' }).first()).toBeVisible();
    await page.goto('/lgpd');
    await expect(
      page.getByRole('heading', { name: /Solicitações de dados|LGPD/ }).first(),
    ).toBeVisible();
    expect(await violacoes()).toEqual([]);
  });

  test('the service worker registers and the offline emergency page works under the policy', async ({
    page,
    context,
  }) => {
    const violacoes = await vigiarViolacoes(page);
    await page.goto('/emergencia');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
      .toBe(true);
    await expect
      .poll(() => page.evaluate(async () => (await caches.keys()).length))
      .toBeGreaterThan(0);
    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Contato de emergência' })).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
    expect(await violacoes()).toEqual([]);
  });
});
