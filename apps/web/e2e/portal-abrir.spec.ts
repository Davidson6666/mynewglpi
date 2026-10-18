import { expect, test, type Page } from '@playwright/test';
import { BASE, montarPdf } from '../../api/test/helpers/pdf.js';
import {
  credenciais,
  dadosPasso13,
  entrarComEmail,
  entrarComo,
  semRolagemHorizontal,
} from './apoio';

// Customer opens a ticket (step 8). Runs in the "celular" and "desktop" projects.
// The seeded customer ('cliente') has exactly one machine (RECEPCAO-01) and one unit, so the
// machine is preselected. Uploads go to the test bucket with the fake scanner (playwright.config.ts).

// 1x1 PNG, fictitious. Sharp re-encodes it on the API side.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = montarPdf(BASE);

const CHAVE_RASCUNHO = 'rascunho-chamado:';

async function chavesRascunho(page: Page): Promise<string[]> {
  return page.evaluate(
    (prefixo) => Object.keys(localStorage).filter((c) => c.startsWith(prefixo)),
    CHAVE_RASCUNHO,
  );
}

async function abrirFormulario(page: Page): Promise<void> {
  await page.goto('/meus-chamados/novo');
  await expect(page.getByRole('heading', { level: 1, name: 'Abrir chamado' })).toBeVisible();
  // Wait for the form data (the preselected machine) before typing.
  await expect(page.getByLabel('Máquina (opcional)')).not.toHaveValue('');
}

async function enviarChamado(page: Page, titulo: string, urgencia: RegExp): Promise<void> {
  await page.getByRole('radio', { name: urgencia }).check();
  await page.getByLabel('Título curto').fill(titulo);
  await page.getByLabel('Descrição').fill('Descrição de teste para a equipe analisar.');
  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Recebemos o seu chamado' }),
  ).toBeVisible();
}

test('abre o chamado: máquina preselecionada, confirmação e chamado criado', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await page.getByRole('link', { name: 'Abrir chamado' }).click();
  await expect(page).toHaveURL('/meus-chamados/novo');
  await expect(page.getByLabel('Máquina (opcional)')).toHaveValue(credenciais().maquinaId);

  await enviarChamado(page, 'Sem impressão no financeiro', /Alto/);
  await expect(page.getByText(/^HOSP-EX-\d+$/)).toBeVisible();
  await expect(page.getByText('Primeiro atendimento em até 4 horas')).toBeVisible();
  await semRolagemHorizontal(page);

  await page.getByRole('link', { name: 'Ver o chamado' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: /Sem impressão no financeiro/ }),
  ).toBeVisible();
});

test('formulário vazio: erros em português e foco no primeiro campo inválido', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await abrirFormulario(page);
  await page.getByRole('button', { name: 'Enviar chamado' }).click();

  await expect(page.getByText('Escolha a urgência.')).toBeVisible();
  await expect(page.getByText('Escreva um título curto.')).toBeVisible();
  await expect(
    page.getByText('Conte o que está acontecendo, com pelo menos 10 letras.'),
  ).toBeVisible();
  await expect(page.getByRole('radio', { name: /Crítico/ })).toBeFocused();
  await expect(page.getByLabel('Título curto')).toHaveAttribute('aria-invalid', 'true');
  await semRolagemHorizontal(page);
});

test('rascunho: volta após recarregar, some ao enviar, ao sair e após 24 h', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await abrirFormulario(page);
  await page.getByLabel('Título curto').fill('Rascunho de teste');
  await page.getByLabel('Descrição').fill('Texto que ainda não foi enviado.');
  await expect(page.getByText('Rascunho salvo neste aparelho')).toBeVisible();
  await expect.poll(() => chavesRascunho(page)).toHaveLength(1);

  await page.reload();
  await expect(page.getByLabel('Título curto')).toHaveValue('Rascunho de teste');
  await expect(page.getByLabel('Descrição')).toHaveValue('Texto que ainda não foi enviado.');

  // Sent successfully: the draft is gone.
  await page.getByRole('radio', { name: /Baixo/ }).check();
  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Recebemos o seu chamado' }),
  ).toBeVisible();
  await expect.poll(() => chavesRascunho(page)).toHaveLength(0);

  // Logout through the user menu: the draft goes too.
  await abrirFormulario(page);
  await page.getByLabel('Título curto').fill('Antes de sair');
  await expect.poll(() => chavesRascunho(page)).toHaveLength(1);
  await page.locator('details').first().locator('summary').click();
  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/entrar/);
  await expect.poll(() => chavesRascunho(page)).toHaveLength(0);

  // A draft of 24 h or more is not restored and is deleted.
  await entrarComo(page, 'cliente');
  await abrirFormulario(page);
  await page.getByLabel('Título curto').fill('Rascunho antigo');
  await expect.poll(() => chavesRascunho(page)).toHaveLength(1);
  // Leave the form first: a page unload would save the draft again with a fresh date.
  await page.goto('/meus-chamados');
  await expect(page.getByRole('heading', { level: 1, name: 'Meus chamados' })).toBeVisible();
  await page.evaluate((prefixo) => {
    for (const chave of Object.keys(localStorage)) {
      if (!chave.startsWith(prefixo)) continue;
      const guardado = JSON.parse(localStorage.getItem(chave) ?? '{}') as { iniciadoEm: number };
      guardado.iniciadoEm = Date.now() - 25 * 3_600_000;
      localStorage.setItem(chave, JSON.stringify(guardado));
    }
  }, CHAVE_RASCUNHO);
  await page.goto('/meus-chamados/novo');
  await expect(page.getByRole('heading', { level: 1, name: 'Abrir chamado' })).toBeVisible();
  await expect(page.getByLabel('Título curto')).toHaveValue('');
  await expect.poll(() => chavesRascunho(page)).toHaveLength(0);
});

test('sair logo depois de digitar não deixa o rascunho para trás (salvamento pendente cancelado)', async ({
  page,
}) => {
  await entrarComo(page, 'cliente');
  await abrirFormulario(page);
  // Frozen browser clock: the 500 ms save is still waiting when the user logs out. Time only
  // moves when the test says so, so the outcome does not depend on how fast the machine is.
  await page.clock.install();
  await page.getByLabel('Título curto').fill('Texto digitado um instante antes de sair');
  expect(await chavesRascunho(page)).toHaveLength(0);
  await page.locator('details').first().locator('summary').click();
  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/entrar/);
  // Now let the waiting timer fire: it must not write anything.
  await page.clock.runFor(5_000);
  expect(await chavesRascunho(page)).toHaveLength(0);
});

test('anexos: foto e PDF ficam em verificação no chamado', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await abrirFormulario(page);
  await page.getByRole('radio', { name: /Normal/ }).check();
  await page.getByLabel('Título curto').fill('Anexos de teste no sistema');
  await page.getByLabel('Descrição').fill('Envio de foto e PDF para a equipe analisar.');
  await page.getByLabel('Anexos (opcional)').setInputFiles([
    { name: 'foto-tela.png', mimeType: 'image/png', buffer: PNG },
    { name: 'manual.pdf', mimeType: 'application/pdf', buffer: PDF },
  ]);
  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Recebemos o seu chamado' }),
  ).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.getByRole('link', { name: 'Ver o chamado' }).click();
  const anexos = page.getByRole('region', { name: 'Anexos' });
  await expect(anexos).toContainText('foto-tela.png');
  await expect(anexos).toContainText('manual.pdf');
  await expect(anexos.getByText('Em verificação')).toHaveCount(2);
  await semRolagemHorizontal(page);
});

test('arquivo de tipo não aceito: o chamado é criado e o aviso aparece', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await abrirFormulario(page);
  await page.getByRole('radio', { name: /Normal/ }).check();
  await page.getByLabel('Título curto').fill('Chamado com arquivo de texto');
  await page.getByLabel('Descrição').fill('Anexo de texto simples, que não é aceito.');
  await page.getByLabel('Anexos (opcional)').setInputFiles({
    name: 'nota.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Texto simples de teste.'),
  });
  await page.getByRole('button', { name: 'Enviar chamado' }).click();

  await expect(
    page.getByRole('heading', { level: 1, name: 'Recebemos o seu chamado' }),
  ).toBeVisible();
  await expect(page.getByText(/^HOSP-EX-\d+$/)).toBeVisible();
  await expect(page.getByRole('alert')).toContainText(
    'O chamado foi aberto, mas o arquivo nota.txt não foi enviado: Envie uma imagem (JPEG, PNG ou WEBP) ou um PDF.',
  );
});

test('celular: o botão Abrir chamado fica fixo embaixo e não cobre o último chamado', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'celular', 'fixed bar exists only on phones');
  await entrarComo(page, 'cliente');
  await page.goto('/meus-chamados');
  await expect(page.getByRole('heading', { level: 1, name: 'Meus chamados' })).toBeVisible();

  // Wait for the whole list (the seed has four open tickets in two blocks) before scrolling:
  // measuring while cards are still arriving made this test depend on the machine's speed.
  await expect(page.getByRole('link', { name: /Impressora da recepção/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Sistema de ponto/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Computador sem acesso/ })).toBeVisible();

  const botao = page.getByRole('link', { name: 'Abrir chamado' });
  await page.evaluate(() =>
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
  );
  const caixa = await botao.boundingBox();
  const altura = page.viewportSize()?.height ?? 0;
  expect(caixa).not.toBeNull();
  if (!caixa) return;
  expect(caixa.height).toBeGreaterThanOrEqual(48);
  expect(Math.abs(caixa.y + caixa.height - altura)).toBeLessThanOrEqual(1);

  const ultimo = await page.locator('main li a').last().boundingBox();
  expect(ultimo).not.toBeNull();
  if (!ultimo) return;
  expect(ultimo.y + ultimo.height).toBeLessThanOrEqual(caixa.y);
});

test('busca do portal: acha pelo título, pede 2 letras e avisa quando não há nada', async ({
  page,
}) => {
  await entrarComo(page, 'cliente');
  const busca = page.getByRole('searchbox', { name: 'Buscar chamados e máquinas' });

  await busca.fill('Impressora');
  await busca.press('Enter');
  await expect(page).toHaveURL(/\/meus-chamados\/busca\?q=Impressora/);
  await expect(page.getByRole('heading', { level: 1, name: 'Resultados da busca' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: /Impressora da recepção não imprime/ }),
  ).toBeVisible();

  // Machines: name and sector only, never the technical data.
  await busca.fill('Recepção');
  await busca.press('Enter');
  const maquinas = page.getByRole('region', { name: 'Máquinas' });
  await expect(maquinas).toContainText('RECEPCAO-01');
  const texto = await page.locator('body').innerText();
  for (const proibido of [
    '192.168.10.21',
    'SN-ABC-001',
    '123456789',
    'PAT-0001',
    'maria.recepcao',
  ]) {
    expect(texto, `search shows "${proibido}"`).not.toContain(proibido);
  }

  await busca.fill('a');
  await busca.press('Enter');
  await expect(page.getByText('Escreva ao menos 2 letras.')).toBeVisible();

  await busca.fill('zzqx');
  await busca.press('Enter');
  await expect(page.getByText('Nada encontrado para “zzqx”.')).toBeVisible();
  await semRolagemHorizontal(page);
});

test('sem rolagem horizontal: início, formulário, confirmação e busca', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await expect(page.getByRole('heading', { level: 1, name: 'Meus chamados' })).toBeVisible();
  await semRolagemHorizontal(page);

  await abrirFormulario(page);
  await semRolagemHorizontal(page);

  await enviarChamado(page, 'Teste de rolagem na tela de confirmação', /Baixo/);
  await semRolagemHorizontal(page);

  await page.goto('/meus-chamados/busca?q=Impressora');
  await expect(page.getByRole('link', { name: /Impressora da recepção/ })).toBeVisible();
  await semRolagemHorizontal(page);
});

// Emulated version of criterion 25 (the draft survives a bad connection). Chromium DevTools
// network emulation: offline for the failed send, then a slow connection (800 ms latency,
// about 50 KB/s) for the retry, then back to normal. The draft is kept on this device.
test('criterion 25, emulated: bad connection keeps the typed text and the retry sends it', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const MSG_FALHA = 'Não foi possível enviar. Verifique sua conexão e tente de novo.';
  const TITULO = 'Conexão ruim no financeiro';
  const DESCRICAO = 'Teste de envio com conexão instável.';

  await entrarComo(page, 'cliente');
  await abrirFormulario(page);
  await page.getByRole('radio', { name: /Alto/ }).check();
  await page.getByLabel('Título curto').fill(TITULO);
  await page.getByLabel('Descrição').fill(DESCRICAO);
  await expect.poll(() => chavesRascunho(page)).toHaveLength(1);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });

  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(page.getByText(MSG_FALHA)).toBeVisible({ timeout: 30_000 });
  // Nothing typed is lost, and the draft is still on the device.
  await expect(page.getByLabel('Título curto')).toHaveValue(TITULO);
  await expect(page.getByLabel('Descrição')).toHaveValue(DESCRICAO);
  await expect(page.getByRole('radio', { name: /Alto/ })).toBeChecked();
  expect(await chavesRascunho(page)).toHaveLength(1);

  // Back online, on a slow connection.
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 800,
    downloadThroughput: 50 * 1024,
    uploadThroughput: 50 * 1024,
  });
  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Recebemos o seu chamado' }),
  ).toBeVisible({ timeout: 90_000 });
  await expect.poll(() => chavesRascunho(page), { timeout: 30_000 }).toHaveLength(0);

  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
});

// Step 12: every send of one form carries the same send key (chaveEnvio). The API answers a retry
// of a send it already processed with the same ticket, so a lost answer never makes two tickets.
const MSG_FALHA_ENVIO = 'Não foi possível enviar. Verifique sua conexão e tente de novo.';
const RE_CHAVE_ENVIO = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Fills the form of a customer with a title that only this test uses. */
async function preencherChamado(page: Page, titulo: string): Promise<void> {
  await page.getByRole('radio', { name: /Normal/ }).check();
  await page.getByLabel('Título curto').fill(titulo);
  await page.getByLabel('Descrição').fill('Envio de teste com chave de envio.');
}

/** Titles of the customer's open tickets, counted on the server (no UI timing involved). */
async function vezesNoPortal(page: Page, titulo: string): Promise<number> {
  const texto = await page.evaluate(async () => {
    const r = await fetch('/api/portal/inicio', { credentials: 'same-origin' });
    return r.text();
  });
  return texto.split(titulo).length - 1;
}

test('envio com a conexão caindo: o reenvio manda a mesma chave de envio nas duas vezes', async ({
  page,
}) => {
  const titulo = `Reenvio com a mesma chave ${Date.now()}`;
  const corpos: { chaveEnvio?: string; titulo?: string }[] = [];
  page.on('request', (pedido) => {
    if (pedido.method() === 'POST' && new URL(pedido.url()).pathname === '/api/portal/chamados') {
      corpos.push(pedido.postDataJSON() as { chaveEnvio?: string; titulo?: string });
    }
  });

  await entrarComo(page, 'cliente');
  await abrirFormulario(page);
  await preencherChamado(page, titulo);

  // The first send never reaches the server: the browser sees a network failure.
  let primeiro = true;
  await page.route('**/api/portal/chamados', async (rota) => {
    if (primeiro && rota.request().method() === 'POST') {
      primeiro = false;
      await rota.abort('internetdisconnected');
      return;
    }
    await rota.continue();
  });
  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(page.getByText(MSG_FALHA_ENVIO)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel('Título curto')).toHaveValue(titulo);

  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Recebemos o seu chamado' }),
  ).toBeVisible();
  await page.unroute('**/api/portal/chamados');

  expect(corpos).toHaveLength(2);
  const [a, b] = corpos;
  expect(a?.titulo).toBe(titulo);
  expect(a?.chaveEnvio).toMatch(RE_CHAVE_ENVIO);
  expect(b?.chaveEnvio).toBe(a?.chaveEnvio);
  expect(await vezesNoPortal(page, titulo)).toBe(1);
});

test('resposta perdida: o reenvio mostra o chamado criado e não cria um segundo', async ({
  page,
}) => {
  const titulo = `Resposta perdida ${Date.now()}`;
  await entrarComo(page, 'cliente');
  await abrirFormulario(page);
  await preencherChamado(page, titulo);

  // The first send reaches the server (the ticket is created) but the browser never gets the
  // answer: the route is fetched, then aborted.
  let primeiro = true;
  await page.route('**/api/portal/chamados', async (rota) => {
    if (primeiro && rota.request().method() === 'POST') {
      primeiro = false;
      await rota.fetch();
      await rota.abort('connectionreset');
      return;
    }
    await rota.continue();
  });
  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(page.getByText(MSG_FALHA_ENVIO)).toBeVisible({ timeout: 30_000 });

  // Back to the normal network, then the same send again.
  await page.unroute('**/api/portal/chamados');
  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Recebemos o seu chamado' }),
  ).toBeVisible();
  await expect(page.getByText(/^HOSP-EX-\d+$/)).toBeVisible();

  expect(await vezesNoPortal(page, titulo)).toBe(1);
});

/** The send key saved in this device's draft of the form (null when there is no draft). */
async function chaveEnvioDoRascunho(page: Page): Promise<string | undefined> {
  return page.evaluate((prefixo) => {
    const chave = Object.keys(localStorage).find((c) => c.startsWith(prefixo));
    if (!chave) return undefined;
    const guardado = JSON.parse(localStorage.getItem(chave) ?? '{}') as { chaveEnvio?: string };
    return guardado.chaveEnvio;
  }, CHAVE_RASCUNHO);
}

// Step 13 (correction of step 12): a 409 means the send key already went with other text, so the
// first send may have created the ticket. The key is kept, the form is blocked, and only the
// "Conferi" button makes a new key. Rotating it on a 409 would let the person create two tickets.
test('resposta perdida e texto editado: o 409 mantém a chave, bloqueia o envio e só "Conferi" troca a chave', async ({
  page,
}, testInfo) => {
  const titulo = `Envio com resposta perdida ${Date.now()}`;
  const corpos: { chaveEnvio?: string; titulo?: string }[] = [];
  page.on('request', (pedido) => {
    if (pedido.method() === 'POST' && new URL(pedido.url()).pathname === '/api/portal/chamados') {
      corpos.push(pedido.postDataJSON() as { chaveEnvio?: string; titulo?: string });
    }
  });

  // Its own customer (step 13 seed), so the shared customer's hourly ticket limit is not used up.
  await entrarComEmail(page, dadosPasso13(testInfo.project.name).abertura409.email);
  await abrirFormulario(page);
  await preencherChamado(page, titulo);

  // The first send reaches the server (the ticket is created), but the answer is lost.
  let primeiro = true;
  await page.route('**/api/portal/chamados', async (rota) => {
    if (primeiro && rota.request().method() === 'POST') {
      primeiro = false;
      await rota.fetch();
      await rota.abort('connectionreset');
      return;
    }
    await rota.continue();
  });
  await page.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(page.getByText(MSG_FALHA_ENVIO)).toBeVisible({ timeout: 30_000 });
  await page.unroute('**/api/portal/chamados');

  // The person edits the text and sends again: same send key, other content, so the API says 409.
  await page.getByLabel('Título curto').fill(`${titulo} (editado)`);
  await page.getByRole('button', { name: 'Enviar chamado' }).click();

  const aviso = page
    .getByRole('alert')
    .filter({ hasText: 'Seu envio anterior pode já ter sido registrado.' });
  await expect(aviso).toBeVisible();
  await expect(aviso.getByText('Confira Meus chamados antes de enviar de novo.')).toBeVisible();
  await expect(aviso.getByRole('link', { name: 'Ver Meus chamados' })).toHaveAttribute(
    'href',
    '/meus-chamados/todos',
  );
  // The three most recent tickets are listed inline: the one the lost answer hid is there.
  await expect(aviso.getByText(titulo)).toBeVisible();

  const enviar = page.getByRole('button', { name: 'Enviar chamado' });
  await expect(enviar).toBeDisabled();
  await expect(page.getByText('Enviar agora pode criar um chamado repetido.')).toBeVisible();

  expect(corpos).toHaveLength(2);
  expect(corpos[0]?.chaveEnvio).toMatch(RE_CHAVE_ENVIO);
  expect(corpos[1]?.chaveEnvio).toBe(corpos[0]?.chaveEnvio);
  // The draft still holds that same key.
  await expect.poll(() => chaveEnvioDoRascunho(page)).toBe(corpos[0]?.chaveEnvio);

  // Only "Conferi" makes a new key: the alert goes, the button works, the draft has the new key.
  await page.getByRole('button', { name: 'Conferi: o chamado não foi registrado' }).click();
  await expect(aviso).toBeHidden();
  await expect(enviar).toBeEnabled();
  await expect.poll(() => chaveEnvioDoRascunho(page)).toMatch(RE_CHAVE_ENVIO);
  expect(await chaveEnvioDoRascunho(page)).not.toBe(corpos[0]?.chaveEnvio);

  await enviar.click();
  await expect.poll(() => corpos.length).toBe(3);
  expect(corpos[2]?.chaveEnvio).toMatch(RE_CHAVE_ENVIO);
  expect(corpos[2]?.chaveEnvio).not.toBe(corpos[0]?.chaveEnvio);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Recebemos o seu chamado' }),
  ).toBeVisible();
});
