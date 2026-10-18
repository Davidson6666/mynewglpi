// Step 12 (docs/etapa-4.md): the installable portal in a REAL browser, against the production
// build (the `pwa` project: vite preview + its own API). Proves the emergency page works offline
// and without login, and that the service worker and the device caches never hold customer data,
// also after logout. The rules of the worker itself are unit-tested in src/sw/sw.test.ts.
import { expect, test, type Page } from '@playwright/test';
import { entrarComo } from './apoio';

const DADOS_EMERGENCIA = '/api/publico/emergencia';
// Data of the seeded customer (seed-portal.ts): must never be found in any cache.
const SEGREDOS = ['SEGREDO-INTERNO-E2E', 'Impressora da recepção não imprime'];

interface CacheLido {
  nome: string;
  urls: string[];
  corpos: string;
}

/** Everything stored in the caches of this origin, as paths and the text of the bodies. */
async function lerCaches(page: Page): Promise<CacheLido[]> {
  return page.evaluate(async () => {
    const saida: { nome: string; urls: string[]; corpos: string }[] = [];
    for (const nome of await caches.keys()) {
      const cache = await caches.open(nome);
      const urls: string[] = [];
      let corpos = '';
      for (const pedido of await cache.keys()) {
        urls.push(new URL(pedido.url).pathname);
        const r = await cache.match(pedido);
        corpos += (await r?.text()) ?? '';
      }
      saida.push({ nome, urls: urls.sort(), corpos });
    }
    return saida;
  });
}

/** The page is controlled by an active worker and the install finished (the cache exists). */
async function esperarServicoPronto(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      message: 'the worker controls the page',
    })
    .toBe(true);
  await expect
    .poll(async () => (await lerCaches(page)).some((c) => c.urls.includes(DADOS_EMERGENCIA)), {
      message: 'the install stored the emergency data',
    })
    .toBe(true);
}

async function abrirEmergenciaComServico(page: Page): Promise<void> {
  await page.goto('/emergencia');
  await expect(page.getByRole('heading', { name: 'Contato de emergência' })).toBeVisible();
  await esperarServicoPronto(page);
}

test.describe('the worker and the cache', () => {
  test('registers and keeps only a closed list: the shell, the build files and the emergency data', async ({
    page,
  }) => {
    await abrirEmergenciaComServico(page);
    const todos = await lerCaches(page);
    expect(todos).toHaveLength(1);
    expect(todos[0]?.nome).toMatch(/^cybertec-casca-[0-9a-f]{12}$/);
    const urls = todos[0]!.urls;
    expect(urls).toEqual(
      expect.arrayContaining(['/index.html', '/manifest.webmanifest', DADOS_EMERGENCIA]),
    );
    expect(urls.some((u) => /^\/assets\/.+\.js$/.test(u))).toBe(true);
    // The only /api path that may ever be kept.
    expect(urls.filter((u) => u.startsWith('/api/'))).toEqual([DADOS_EMERGENCIA]);
  });
});

test.describe('installable', () => {
  test('the manifest and its icons are served, and the page links them', async ({ page }) => {
    await page.goto('/emergencia');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    );
    const respostas = await page.evaluate(async () => {
      const m = await fetch('/manifest.webmanifest');
      const manifesto = (await m.json()) as { icons: { src: string }[] };
      const icones = await Promise.all(
        manifesto.icons.map(async (i) => {
          const r = await fetch(i.src);
          return { src: i.src, status: r.status, tipo: r.headers.get('content-type') };
        }),
      );
      return { status: m.status, icones };
    });
    expect(respostas.status).toBe(200);
    expect(respostas.icones.length).toBe(3);
    for (const i of respostas.icones) {
      expect(i.status, i.src).toBe(200);
      expect(i.tipo, i.src).toBe('image/png');
    }
  });
});

test.describe('the emergency page without login and without network', () => {
  test('works offline, from the cache of the installed app, with no login', async ({
    page,
    context,
  }) => {
    await abrirEmergenciaComServico(page);
    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page).toHaveURL(/\/emergencia$/);
      await expect(page.getByRole('heading', { name: 'Contato de emergência' })).toBeVisible();
      await expect(page.getByText('(11) 4000-1234')).toBeVisible();
      // The WhatsApp link: the number and nothing else.
      const link = page.getByRole('link', { name: /WhatsApp/i });
      await expect(link).toHaveAttribute('href', 'https://wa.me/5511999998888');
      // A brand-new tab, still offline, also gets it.
      const outra = await context.newPage();
      await outra.goto('/emergencia');
      await expect(outra.getByRole('heading', { name: 'Contato de emergência' })).toBeVisible();
      await expect(outra.getByText('(11) 4000-1234')).toBeVisible();
      await outra.close();
    } finally {
      await context.setOffline(false);
    }
  });

  test('offline, any other address gets only the static shell: never customer data', async ({
    page,
    context,
  }) => {
    await abrirEmergenciaComServico(page);
    await context.setOffline(true);
    try {
      await page.goto('/meus-chamados');
      const texto = await page.locator('body').innerText();
      for (const s of SEGREDOS) expect(texto).not.toContain(s);
    } finally {
      await context.setOffline(false);
    }
  });
});

test.describe('customer data never reaches a device cache', () => {
  async function navegarComDados(page: Page): Promise<void> {
    await entrarComo(page, 'cliente');
    await page.goto('/meus-chamados/todos');
    await page.getByText('Impressora da recepção não imprime').first().click();
    await expect(page.getByText('Impressora da recepção não imprime').first()).toBeVisible();
    await page.goto('/minha-empresa');
    await expect(page.getByRole('heading', { name: 'Minha empresa' })).toBeVisible();
    await page.getByRole('button', { name: /Avisos/ }).click();
  }

  test('while logged in: no /api answer but the emergency one, no ticket address, no data in any body', async ({
    page,
  }) => {
    await abrirEmergenciaComServico(page);
    await navegarComDados(page);
    const todos = await lerCaches(page);
    expect(todos.map((c) => c.nome)).toHaveLength(1);
    for (const c of todos) {
      expect(c.urls.filter((u) => u.startsWith('/api/'))).toEqual([DADOS_EMERGENCIA]);
      expect(c.urls.some((u) => /meus-chamados|minha-empresa|chamados\//.test(u))).toBe(false);
      for (const s of SEGREDOS) expect(c.corpos).not.toContain(s);
    }
  });

  test('every authenticated API answer tells the browser not to keep it (no-store)', async ({
    page,
  }) => {
    await abrirEmergenciaComServico(page);
    await entrarComo(page, 'cliente');
    const respostas: { url: string; controle: string | undefined }[] = [];
    page.on('response', (r) => {
      const u = new URL(r.url());
      if (u.pathname.startsWith('/api/') && u.pathname !== DADOS_EMERGENCIA) {
        respostas.push({ url: u.pathname, controle: r.headers()['cache-control'] });
      }
    });
    await page.goto('/meus-chamados');
    await page.getByRole('link', { name: 'Minhas máquinas' }).click();
    await page.getByRole('link', { name: 'Minha empresa' }).click();
    await expect(page.getByRole('heading', { name: 'Minha empresa' })).toBeVisible();
    expect(respostas.length).toBeGreaterThan(2);
    for (const r of respostas) expect(r.controle, r.url).toBe('no-store');
  });

  test('offline, the worker never answers an /api data request from a cache', async ({
    page,
    context,
  }) => {
    await abrirEmergenciaComServico(page);
    await entrarComo(page, 'cliente');
    await page.goto('/meus-chamados');
    await context.setOffline(true);
    try {
      const resultado = await page.evaluate(async () => {
        try {
          const r = await fetch('/api/portal/chamados', { credentials: 'same-origin' });
          return `answered ${r.status}`;
        } catch {
          return 'network error';
        }
      });
      expect(resultado).toBe('network error');
    } finally {
      await context.setOffline(false);
    }
  });

  test('on logout nothing but the closed list is left, even what was planted by mistake', async ({
    page,
  }) => {
    await abrirEmergenciaComServico(page);
    await navegarComDados(page);
    // Pretend a bug put customer data in the worker's cache and in another cache.
    const nomeDoCache = (await lerCaches(page))[0]!.nome;
    await page.evaluate(async (nome) => {
      const c = await caches.open(nome);
      await c.put('/api/portal/chamados', new Response('SEGREDO-PLANTADO-NO-CACHE-DO-SW'));
      await c.put(
        '/meus-chamados/44444444-4444-4444-8444-444444444444',
        new Response('SEGREDO-PLANTADO-2'),
      );
      const outro = await caches.open('cache-de-dados-do-usuario');
      await outro.put('/api/portal/avisos', new Response('SEGREDO-PLANTADO-3'));
    }, nomeDoCache);
    expect((await lerCaches(page)).length).toBe(2);

    // Log out through the screen.
    await page.locator('summary').filter({ hasText: 'Usuário Teste' }).click();
    await page.getByRole('button', { name: 'Sair' }).click();
    await expect(page).toHaveURL(/\/entrar/);

    await expect
      .poll(async () => {
        const todos = await lerCaches(page);
        return todos.map((c) => c.nome);
      })
      .toEqual([nomeDoCache]);
    await expect
      .poll(async () => {
        const [c] = await lerCaches(page);
        return c ? c.urls.filter((u) => u.startsWith('/api/')) : ['?'];
      })
      .toEqual([DADOS_EMERGENCIA]);
    const [depois] = await lerCaches(page);
    expect(depois!.urls.some((u) => u.includes('meus-chamados'))).toBe(false);
    for (const s of [...SEGREDOS, 'SEGREDO-PLANTADO']) expect(depois!.corpos).not.toContain(s);
  });
});

test.describe('a new version replaces the old cache', () => {
  test('when the worker is installed again, a cache of an older version is deleted', async ({
    page,
  }) => {
    await abrirEmergenciaComServico(page);
    await page.evaluate(async () => {
      const antigo = await caches.open('cybertec-casca-versao-antiga');
      await antigo.put('/index.html', new Response('casca velha'));
    });
    expect((await lerCaches(page)).length).toBe(2);
    // Removing the worker and loading the page again installs and activates it from scratch.
    await page.evaluate(async () => {
      const registro = await navigator.serviceWorker.getRegistration();
      await registro?.unregister();
    });
    await page.reload();
    await esperarServicoPronto(page);
    await expect
      .poll(async () => (await lerCaches(page)).map((c) => c.nome))
      .toEqual([expect.stringMatching(/^cybertec-casca-[0-9a-f]{12}$/)]);
  });
});
