import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type TestInfo,
} from '@playwright/test';
import { TEXTO_AVISO_RESPOSTA, TEXTO_AVISO_STATUS } from '@glpi/shared';
import {
  credenciais,
  dadosPasso11,
  emailsPasso10,
  entrarComEmail,
  semRolagemHorizontal,
} from './apoio';

// Step 11 of the customer portal: the bell and the e-mail preferences. Data comes from
// seed-portal.ts (two companies per project name, 'celular' and 'desktop'): company A has three
// unread notices, company B has one. The database writes the notices when the team moves a ticket
// or replies publicly.

const TEXTO_EM_ATENDIMENTO = TEXTO_AVISO_STATUS.em_atendimento;
const TEXTO_AGUARDANDO_PECA = TEXTO_AVISO_STATUS.aguardando_peca;
const MSG_NAO_ENCONTRADO = 'Não encontramos o que você procurou.';
const TEXTO_CONTA_SEGURANCA =
  /Os e-mails de convite, de recuperação de senha e de acesso à conta são sempre enviados/;

function projeto(testInfo: TestInfo): string {
  return testInfo.project.name;
}

/** A browser context with no cookies: another person on the same device. */
async function novoContexto(browser: Browser, page: Page): Promise<BrowserContext> {
  return browser.newContext({ locale: 'pt-BR', viewport: page.viewportSize() ?? undefined });
}

/** Opens the bell. Its name is "Avisos" or "Avisos, N não lidos". */
async function abrirSino(page: Page, nome: string | RegExp = /^Avisos/): Promise<void> {
  await page.getByRole('button', { name: nome }).click();
  await expect(page.getByRole('region', { name: 'Avisos', exact: true })).toBeVisible();
}

test('sino: mostra os 3 avisos, abre um aviso e marca todos como lidos', async ({
  page,
}, testInfo) => {
  const d = dadosPasso11(projeto(testInfo));
  await entrarComEmail(page, d.emailA);

  await expect(page.getByRole('button', { name: 'Avisos, 3 não lidos' })).toBeVisible();
  await abrirSino(page, 'Avisos, 3 não lidos');
  const painel = page.getByRole('region', { name: 'Avisos', exact: true });
  for (const texto of [TEXTO_EM_ATENDIMENTO, TEXTO_AGUARDANDO_PECA, TEXTO_AVISO_RESPOSTA]) {
    await expect(painel.getByText(texto)).toBeVisible();
  }
  await expect(painel.getByText('Novo', { exact: true })).toHaveCount(3);
  // The customer sees plain sentences, never the internal status names.
  await expect(painel).not.toContainText('aguardando_peca');
  await expect(painel).not.toContainText('em_atendimento');
  await expect(painel).toContainText(`Chamado ${d.numerosA.comentario}`);
  await semRolagemHorizontal(page);

  // Clicking a notice opens its ticket and marks that one notice as read.
  await painel.getByRole('link', { name: new RegExp(TEXTO_AVISO_RESPOSTA) }).click();
  await expect(page).toHaveURL(`/meus-chamados/${d.chamadoComentarioId}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(d.titulosA.comentario);
  await expect(page.getByRole('button', { name: 'Avisos, 2 não lidos' })).toBeVisible();

  await abrirSino(page, 'Avisos, 2 não lidos');
  await page.getByRole('button', { name: 'Marcar todos como lidos' }).click();
  await expect(page.getByRole('button', { name: 'Avisos', exact: true })).toBeVisible();

  // Still zero after a reload; the read notices stay listed, without the "Novo" mark.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Avisos', exact: true })).toBeVisible();
  await abrirSino(page, 'Avisos');
  const painelDepois = page.getByRole('region', { name: 'Avisos', exact: true });
  await expect(painelDepois.getByText(TEXTO_EM_ATENDIMENTO)).toBeVisible();
  await expect(painelDepois.getByText('Novo', { exact: true })).toHaveCount(0);
});

test('outra empresa: o sino mostra só o seu aviso, sem nada da empresa A', async ({
  page,
  browser,
}, testInfo) => {
  const d = dadosPasso11(projeto(testInfo));
  const contexto = await novoContexto(browser, page);
  try {
    const outra = await contexto.newPage();
    await entrarComEmail(outra, d.emailB);
    await abrirSino(outra, 'Avisos, 1 não lidos');
    const painel = outra.getByRole('region', { name: 'Avisos', exact: true });
    await expect(painel.getByText(TEXTO_EM_ATENDIMENTO)).toBeVisible();
    const texto = await painel.innerText();
    for (const proibido of [...Object.values(d.numerosA), ...Object.values(d.titulosA)]) {
      expect(texto, `bell shows ${proibido}`).not.toContain(proibido);
    }
  } finally {
    await contexto.close();
  }
});

test('preferências de e-mail: desliga um aviso, salva, recarrega e continua desligado', async ({
  page,
}, testInfo) => {
  const d = dadosPasso11(projeto(testInfo));
  await entrarComEmail(page, d.emailA);
  await page.goto('/minha-empresa');

  const bloco = page.getByRole('region', { name: 'Avisos por e-mail' });
  const nomeStatus = 'Quando o status do meu chamado mudar';
  const nomeResposta = 'Quando a equipe responder o meu chamado';
  await expect(bloco.getByRole('checkbox', { name: nomeStatus })).toBeChecked();
  await expect(bloco.getByRole('checkbox', { name: nomeResposta })).toBeChecked();
  await expect(bloco).toContainText(TEXTO_CONTA_SEGURANCA);
  await expect(bloco).toContainText(
    'O e-mail traz só o número do chamado e um link para entrar no portal.',
  );

  await bloco.getByRole('checkbox', { name: nomeStatus }).uncheck();
  await expect(bloco.getByRole('status')).toHaveText('Preferência salva.');

  await page.reload();
  await expect(bloco.getByRole('checkbox', { name: nomeStatus })).not.toBeChecked();
  await expect(bloco.getByRole('checkbox', { name: nomeResposta })).toBeChecked();
  await expect(bloco).toContainText(TEXTO_CONTA_SEGURANCA);
  await semRolagemHorizontal(page);
});

test('link do e-mail: sem sessão pede o login; depois leva ao chamado', async ({
  page,
  browser,
}, testInfo) => {
  const d = dadosPasso11(projeto(testInfo));
  const link = `/entrar?volta=${encodeURIComponent(`/meus-chamados/${d.chamadoStatusId}`)}`;
  const senha = credenciais().senha;

  // Not logged in: the login form, and none of the ticket's data.
  await page.goto(link);
  await expect(page.getByLabel('E-mail')).toBeVisible();
  await expect(page.getByText(d.titulosA.status)).toHaveCount(0);

  await page.getByLabel('E-mail').fill(d.emailA);
  await page.getByLabel('Senha', { exact: true }).fill(senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(`/meus-chamados/${d.chamadoStatusId}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(d.titulosA.status);

  // Another company, same link: the same screen as a ticket that does not exist.
  const contexto = await novoContexto(browser, page);
  try {
    const outra = await contexto.newPage();
    await outra.goto(link);
    await outra.getByLabel('E-mail').fill(d.emailB);
    await outra.getByLabel('Senha', { exact: true }).fill(senha);
    await outra.getByRole('button', { name: 'Entrar' }).click();
    await expect(outra.getByText(MSG_NAO_ENCONTRADO)).toBeVisible({ timeout: 15_000 });
    const textoDoLink = await outra.locator('main').innerText();

    await outra.goto(`/meus-chamados/${randomUUID()}`);
    await expect(outra.getByText(MSG_NAO_ENCONTRADO)).toBeVisible({ timeout: 15_000 });
    expect(await outra.locator('main').innerText()).toBe(textoDoLink);
    await expect(outra.getByText(d.titulosA.status)).toHaveCount(0);
  } finally {
    await contexto.close();
  }

  // Already logged in as A: the link goes straight to the ticket, with no login form.
  await page.goto(link);
  await expect(page).toHaveURL(`/meus-chamados/${d.chamadoStatusId}`);
  await expect(page.getByLabel('E-mail')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(d.titulosA.status);
});

test('link do e-mail com volta perigoso: cai na tela inicial, nunca em outro site', async ({
  page,
  browser,
}, testInfo) => {
  const d = dadosPasso11(projeto(testInfo));
  for (const volta of ['//evil.example', '/\\evil.example']) {
    const contexto = await novoContexto(browser, page);
    try {
      const pagina = await contexto.newPage();
      await pagina.goto(`/entrar?volta=${encodeURIComponent(volta)}`);
      await pagina.getByLabel('E-mail').fill(d.emailA);
      await pagina.getByLabel('Senha', { exact: true }).fill(credenciais().senha);
      await pagina.getByRole('button', { name: 'Entrar' }).click();
      await expect(pagina).toHaveURL('/meus-chamados');
      expect(pagina.url(), `volta ${volta}`).not.toContain('evil.example');
    } finally {
      await contexto.close();
    }
  }
});

test('sino aberto cabe na tela de 360 px sem rolagem horizontal', async ({ page }, testInfo) => {
  const d = dadosPasso11(projeto(testInfo));
  await entrarComEmail(page, d.emailA);
  await page.setViewportSize({ width: 360, height: 800 });
  // The earlier test reads these notices, so the bell may show no count here.
  await abrirSino(page);
  const painel = page.getByRole('region', { name: 'Avisos', exact: true });
  await expect(painel.getByText(TEXTO_EM_ATENDIMENTO)).toBeVisible();
  const caixa = await painel.boundingBox();
  if (!caixa) throw new Error('bell panel is not visible');
  expect(caixa.x).toBeGreaterThanOrEqual(0);
  expect(caixa.x + caixa.width).toBeLessThanOrEqual(360);
  await semRolagemHorizontal(page);
});

// Step 12: the third switch, for the customer manager only (the team's tickets of the units he
// manages). It is off at first and is sent with the two e-mail switches in one PUT.
const NOME_AVISOS_EQUIPE = 'Avisos dos chamados da minha equipe';

test('preferência da equipe: o comum não vê; o gestor liga, salva e o recarregar mantém', async ({
  page,
}, testInfo) => {
  const emails = emailsPasso10(projeto(testInfo));
  await entrarComEmail(page, emails.comum);
  await page.goto('/minha-empresa');
  const blocoComum = page.getByRole('region', { name: 'Avisos por e-mail' });
  await expect(
    blocoComum.getByRole('checkbox', { name: 'Quando a equipe responder o meu chamado' }),
  ).toBeVisible();
  await expect(blocoComum.getByRole('checkbox', { name: NOME_AVISOS_EQUIPE })).toHaveCount(0);
  await expect(blocoComum).not.toContainText('colegas');

  await page.context().clearCookies();
  await entrarComEmail(page, emails.gestor);
  await page.goto('/minha-empresa');
  const bloco = page.getByRole('region', { name: 'Avisos por e-mail' });
  const interruptor = bloco.getByRole('checkbox', { name: NOME_AVISOS_EQUIPE });
  await expect(interruptor).toBeVisible();
  await expect(interruptor).not.toBeChecked();
  await expect(bloco).toContainText(
    'Receba também os avisos dos chamados dos seus colegas, nas unidades que você gerencia.',
  );

  const envio = page.waitForRequest(
    (r) => r.method() === 'PUT' && new URL(r.url()).pathname === '/api/portal/preferencias-aviso',
  );
  await interruptor.check();
  expect((await envio).postDataJSON()).toEqual({
    emailStatus: true,
    emailResposta: true,
    avisosEquipe: true,
  });
  await expect(bloco.getByRole('status')).toHaveText('Preferência salva.');

  await page.reload();
  await expect(bloco.getByRole('checkbox', { name: NOME_AVISOS_EQUIPE })).toBeChecked();
  await expect(
    bloco.getByRole('checkbox', { name: 'Quando o status do meu chamado mudar' }),
  ).toBeChecked();
  await semRolagemHorizontal(page);
});

test('sino: abrir o sino busca os avisos de novo', async ({ page }, testInfo) => {
  const d = dadosPasso11(projeto(testInfo));
  await entrarComEmail(page, d.emailA);
  const sino = page.getByRole('button', { name: /^Avisos/ });
  await expect(sino).toBeVisible();
  const busca = page.waitForRequest(
    (r) => r.method() === 'GET' && new URL(r.url()).pathname === '/api/portal/avisos',
  );
  await sino.click();
  await busca;
  await expect(page.getByRole('region', { name: 'Avisos', exact: true })).toBeVisible();
});
