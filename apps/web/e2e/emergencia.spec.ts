import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { credenciais, dadosPasso10, dadosPasso11, semRolagemHorizontal } from './apoio';

// Step 12: the public emergency page (/emergencia), the login link to it, and the install banner
// (shown only after login). Runs in the "celular" and "desktop" projects. The API of these runs
// sets CONTATO_TELEFONE='(11) 4000-1234' and CONTATO_WHATSAPP='5511999998888' (playwright.config.ts).

const TELEFONE = '(11) 4000-1234';
const HREF_TELEFONE = 'tel:1140001234';
const HREF_WHATSAPP = 'https://wa.me/5511999998888';
const DIA_MS = 24 * 60 * 60 * 1000;
const CHAVE_DISPENSA = 'instalacao-dispensada-ate';
const TEXTO_BANNER = 'Instale o portal no seu aparelho para abrir mais rápido.';

/** Synthetic browser offer, dispatched by the test (the real one depends on the browser). */
const DISPARAR_OFERTA = () =>
  window.dispatchEvent(
    Object.assign(new Event('beforeinstallprompt'), {
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    }),
  );

function projeto(testInfo: TestInfo): string {
  return testInfo.project.name;
}

/** Logs in on the login screen the page already shows (no reload: the install offer stays). */
async function entrarNaMesmaPagina(page: Page): Promise<void> {
  const c = credenciais();
  await page.getByLabel('E-mail').fill(c.usuarios.cliente.email);
  await page.getByLabel('Senha', { exact: true }).fill(c.senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).not.toHaveURL(/\/entrar/);
  await expect(page.getByRole('heading', { level: 1, name: 'Meus chamados' })).toBeVisible();
}

test('página de emergência abre sem login e não chama a sessão nem a API do cliente', async ({
  page,
}) => {
  const chamadas: string[] = [];
  page.on('request', (pedido) => {
    const caminho = new URL(pedido.url()).pathname;
    if (caminho.startsWith('/api/')) chamadas.push(caminho);
  });

  await page.goto('/emergencia');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Contato de emergência' }),
  ).toBeVisible();
  await expect(page.getByText('Se a internet da sua empresa estiver fora')).toBeVisible();
  await expect(page.getByRole('link', { name: TELEFONE })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Horário de atendimento' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Próximos dias em que a loja fecha' }),
  ).toBeVisible();

  expect(chamadas).toContain('/api/publico/emergencia');
  expect(chamadas.filter((c) => c !== '/api/publico/emergencia')).toEqual([]);
  await semRolagemHorizontal(page);
});

test('página de emergência: telefone, WhatsApp, horário e feriados', async ({ page }) => {
  await page.goto('/emergencia');
  const telefone = page.getByRole('link', { name: TELEFONE });
  await expect(telefone).toHaveAttribute('href', HREF_TELEFONE);

  const whatsapp = page.getByRole('link', { name: 'Chamar no WhatsApp' });
  await expect(whatsapp).toHaveAttribute('href', HREF_WHATSAPP);
  await expect(whatsapp).toHaveAttribute('target', '_blank');
  await expect(whatsapp).toHaveAttribute('rel', /noopener/);

  // One line per weekday, Monday first; a closed day says so.
  await expect(page.getByRole('listitem').filter({ hasText: 'Segunda-feira:' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Domingo:' })).toBeVisible();
  await expect(page.getByText(/Informações de \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/)).toBeVisible();

  // Holidays: a list of dd/mm/aaaa dates, or the plain "none" sentence.
  const feriados = page.getByRole('heading', { name: 'Próximos dias em que a loja fecha' });
  await expect(feriados).toBeVisible();
  const nenhum = page.getByText('Nenhum feriado fechado nos próximos dias.');
  const algum = page
    .getByRole('listitem')
    .filter({ hasText: /^\d{2}\/\d{2}\/\d{4}/ })
    .first();
  await expect(nenhum.or(algum)).toBeVisible();
  await semRolagemHorizontal(page);
});

test('página de emergência não mostra dados de cliente, chamados nem máquinas', async ({
  page,
}, testInfo) => {
  const d11 = dadosPasso11(projeto(testInfo));
  const d10 = dadosPasso10(projeto(testInfo));
  const proibidos = [
    d11.empresaA,
    d11.empresaB,
    d11.titulosA.status,
    d11.titulosA.comentario,
    ...Object.values(d11.numerosA),
    d10.empresa,
    'FIN-01',
    'FILIAL-01',
    'RECEPCAO-01',
    'Filial Secreta',
    'Paulo Descartável',
    'Ana Souza da Silva',
  ];
  await page.goto('/emergencia');
  await expect(page.getByRole('link', { name: TELEFONE })).toBeVisible();
  const texto = await page.locator('main').innerText();
  for (const proibido of proibidos) {
    expect(texto, `emergency page shows "${proibido}"`).not.toContain(proibido);
  }
});

test('página de emergência cabe em 360 e 390 px sem rolagem horizontal', async ({
  page,
}, testInfo) => {
  // This is the page a person opens when the company's internet is down: if its data takes long, that
  // is a product problem, not a test detail. So the wait is MEASURED, not just made longer: the
  // API answer and the time until the page is usable are recorded, and both have a limit.
  const respostasDaApi: number[] = [];
  page.on('requestfinished', (req) => {
    if (!req.url().endsWith('/api/publico/emergencia')) return;
    const tempo = req.timing();
    respostasDaApi.push(tempo.responseEnd - tempo.requestStart);
  });
  for (const largura of [360, 390]) {
    await page.setViewportSize({ width: largura, height: 800 });
    const inicio = Date.now();
    await page.goto('/emergencia');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Contato de emergência' }),
    ).toBeVisible({ timeout: 15_000 });
    const titulo = Date.now() - inicio;
    await expect(page.getByRole('link', { name: 'Chamar no WhatsApp' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('listitem').filter({ hasText: 'Sexta-feira:' })).toBeVisible({
      timeout: 15_000,
    });
    const pronta = Date.now() - inicio;
    const api = Math.round(respostasDaApi.at(-1) ?? -1);
    testInfo.annotations.push({
      type: 'tempo',
      description: `${largura}px: título ${titulo} ms, página pronta ${pronta} ms, resposta da API ${api} ms`,
    });
    // The server side was measured at 5 ms (p50) and 104 ms (50 at once): more than 2 s is a defect.
    expect(api, 'a resposta de /api/publico/emergencia demorou demais').toBeLessThan(2_000);
    expect(
      pronta,
      `página pronta em ${pronta} ms (título ${titulo} ms, API ${api} ms)`,
    ).toBeLessThan(5_000);
    await semRolagemHorizontal(page);
  }
});

test('tela de login tem o link para o contato de emergência', async ({ page }) => {
  await page.goto('/entrar');
  await page.getByRole('link', { name: 'Sem internet? Contato de emergência' }).click();
  await expect(page).toHaveURL('/emergencia');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Contato de emergência' }),
  ).toBeVisible();
});

test('banner de instalação: só depois do login, "Agora não" esconde por 30 dias', async ({
  page,
}) => {
  await page.goto('/entrar');
  await expect(page.getByLabel('E-mail')).toBeVisible();
  // The listener is registered by the app's first script: the offer comes after the form.
  await page.evaluate(DISPARAR_OFERTA);
  await expect(page.getByText(TEXTO_BANNER)).toHaveCount(0);

  // Same page, no reload: the offer that came on the login screen is still there after login.
  await entrarNaMesmaPagina(page);
  await expect(page.getByText(TEXTO_BANNER)).toBeVisible();

  await page.getByRole('button', { name: 'Agora não' }).click();
  await expect(page.getByText(TEXTO_BANNER)).toHaveCount(0);

  const agora = Date.now();
  const dispensadoAte = Number(
    await page.evaluate((chave) => localStorage.getItem(chave), CHAVE_DISPENSA),
  );
  expect(dispensadoAte - agora).toBeGreaterThan(29 * DIA_MS);
  expect(dispensadoAte - agora).toBeLessThan(31 * DIA_MS);

  // Reload and a new offer: still hidden.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Meus chamados' })).toBeVisible();
  await page.evaluate(DISPARAR_OFERTA);
  await expect(page.getByText(TEXTO_BANNER)).toHaveCount(0);

  // The 30 days are over: the banner comes back.
  await page.evaluate(([chave, valor]: [string, string]) => localStorage.setItem(chave, valor), [
    CHAVE_DISPENSA,
    String(Date.now() - 1000),
  ] as [string, string]);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Meus chamados' })).toBeVisible();
  await page.evaluate(DISPARAR_OFERTA);
  await expect(page.getByText(TEXTO_BANNER)).toBeVisible();
});

test('banner de instalação não cobre o botão Abrir chamado em 360 px', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'celular', 'the fixed bar exists only on phones');
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/entrar');
  await expect(page.getByLabel('E-mail')).toBeVisible();
  await page.evaluate(DISPARAR_OFERTA);
  await entrarNaMesmaPagina(page);

  const banner = page.getByRole('region', { name: TEXTO_BANNER });
  await expect(banner).toBeVisible();
  const caixaBanner = await banner.boundingBox();
  const caixaBotao = await page.getByRole('link', { name: 'Abrir chamado' }).boundingBox();
  expect(caixaBanner).not.toBeNull();
  expect(caixaBotao).not.toBeNull();
  if (!caixaBanner || !caixaBotao) return;
  expect(caixaBanner.y + caixaBanner.height).toBeLessThanOrEqual(caixaBotao.y);
  await semRolagemHorizontal(page);
});
