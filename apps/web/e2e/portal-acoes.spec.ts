import { expect, test, type Page, type TestInfo } from '@playwright/test';
import {
  chamadosPasso9,
  emailPasso9,
  entrarComEmail,
  entrarComo,
  semRolagemHorizontal,
} from './apoio';

// Customer actions on a ticket (step 9): comment, confirm, "O problema continua".
// The data comes from seed-portal.ts, one set of tickets per project ('celular' and 'desktop'),
// so each test uses only the tickets of its own project and the order of the projects does not
// matter. Test order inside this file matters only where noted:
//   - the closed-10-days ticket stays closed after test (6), so test (9) uses it;
//   - the 2-days-closed ticket is reopened by test (5), so it is not used later.

const TEXTO_CAMPO = 'O que continua acontecendo?';
const MSG_CURTA = 'Conte o que continua acontecendo, com pelo menos 10 letras.';
const MSG_NAO_ENCONTRADO = 'Não encontramos o que você procurou.';
const TEXTO_DIAS = /dias? úteis? para confirmar|menos de 1 dia útil para confirmar/;

function projeto(testInfo: TestInfo): string {
  return testInfo.project.name;
}

/** Opens the ticket page by id; waits for its heading. */
async function abrirPagina(page: Page, id: string, titulo: string): Promise<void> {
  await page.goto(`/meus-chamados/${id}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(titulo);
}

test('comenta no chamado em atendimento: a mensagem aparece como "Você" e o campo esvazia', async ({
  page,
}, testInfo) => {
  const { comentar } = chamadosPasso9(projeto(testInfo));
  await entrarComEmail(page, emailPasso9());
  await abrirPagina(page, comentar, 'Comentários');

  const campo = page.getByLabel('Escreva uma mensagem');
  await campo.fill('Teste de comentário do passo 9.');
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();

  await expect(campo).toHaveValue('');
  const conversa = page.getByRole('region', { name: 'Conversa' });
  await expect(conversa).toContainText('Teste de comentário do passo 9.');
  await expect(conversa.getByText('Você', { exact: true })).toBeVisible();
  // The field stays usable: the focus came back to it.
  await expect(campo).toBeFocused();
  await semRolagemHorizontal(page);
});

test('texto com HTML aparece como texto, sem executar nem criar elementos', async ({
  page,
}, testInfo) => {
  const { comentar } = chamadosPasso9(projeto(testInfo));
  const TEXTO = '<script>window.__xss=1</script><img src=x onerror="window.__xss=2"> & "aspas"';
  await entrarComEmail(page, emailPasso9());
  await abrirPagina(page, comentar, 'Comentários');

  await page.getByLabel('Escreva uma mensagem').fill(TEXTO);
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();

  // The field empties only after the server answered; before that the typed text is in the page too.
  await expect(page.getByLabel('Escreva uma mensagem')).toHaveValue('');
  const conversa = page.getByRole('region', { name: 'Conversa' });
  await expect(conversa.getByRole('listitem').filter({ hasText: TEXTO })).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as Record<string, unknown>).__xss),
  ).toBeUndefined();
  await expect(conversa.locator('img[src="x"]')).toHaveCount(0);
  await expect(conversa.locator('script')).toHaveCount(0);
});

test('confirma a solução: agradece, encerra e tira o formulário da conversa', async ({
  page,
}, testInfo) => {
  const { confirmar } = chamadosPasso9(projeto(testInfo));
  await entrarComEmail(page, emailPasso9());
  await abrirPagina(page, confirmar, 'Confirmar');

  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();

  await expect(page.getByText('Obrigado! O chamado foi encerrado.')).toBeVisible();
  // The status box comes first; the timeline has the same word further down.
  await expect(page.getByText('Encerrado', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirmar', exact: true })).toHaveCount(0);
  // Closed: "O problema continua" stays available in the closed block.
  await expect(page.getByRole('button', { name: 'O problema continua' })).toBeVisible();
  await expect(page.getByLabel('Escreva uma mensagem')).toHaveCount(0);
  await expect(
    page.getByText('Este chamado está encerrado. Para falar sobre ele, use "O problema continua".'),
  ).toBeVisible();
  await semRolagemHorizontal(page);
});

test('"O problema continua" em chamado resolvido: exige 10 letras e volta para o mesmo técnico', async ({
  page,
}, testInfo) => {
  const { reabrirResolvido } = chamadosPasso9(projeto(testInfo));
  await entrarComEmail(page, emailPasso9());
  await abrirPagina(page, reabrirResolvido, 'Reabrir resolvido');

  await page.getByRole('button', { name: 'O problema continua' }).click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toBeVisible();
  await expect(dialogo).toContainText('Este mesmo chamado volta para o atendimento.');
  const campo = dialogo.getByLabel(TEXTO_CAMPO);
  await expect(campo).toBeFocused();

  // Too short: the message shows and nothing is sent (the confirm button is still there).
  await campo.fill('curto');
  await dialogo.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(dialogo.getByText(MSG_CURTA)).toBeVisible();
  await expect(campo).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('button', { name: 'Confirmar', exact: true })).toBeVisible();

  await campo.fill('A impressora voltou a travar depois de hoje cedo.');
  await dialogo.getByRole('button', { name: 'Enviar', exact: true }).click();

  await expect(page.getByText('Sendo atendido por Carlos', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Conversa' })).toContainText(
    'O problema continua: A impressora voltou a travar depois de hoje cedo.',
  );
  await expect(dialogo).toBeHidden();
  await semRolagemHorizontal(page);
});

test('"O problema continua" em chamado fechado há 2 dias: o mesmo chamado volta para aberto', async ({
  page,
}, testInfo) => {
  const { fechadoRecente } = chamadosPasso9(projeto(testInfo));
  const id = fechadoRecente;
  await entrarComEmail(page, emailPasso9());
  await abrirPagina(page, id, 'Reabrir fechado recente');
  await expect(page.getByText('Encerrado', { exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'O problema continua' }).click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toContainText('Este mesmo chamado volta para o atendimento.');
  await dialogo.getByLabel(TEXTO_CAMPO).fill('Voltou a acontecer depois de encerrar.');
  await dialogo.getByRole('button', { name: 'Enviar', exact: true }).click();

  await expect(page).toHaveURL(new RegExp(`/meus-chamados/${id}$`));
  await expect(
    page.getByText('Recebido, aguardando atendimento', { exact: true }).first(),
  ).toBeVisible();
  await semRolagemHorizontal(page);
});

test('"O problema continua" em chamado fechado há 10 dias: abre um chamado novo ligado a este', async ({
  page,
}, testInfo) => {
  const { fechadoAntigo } = chamadosPasso9(projeto(testInfo));
  await entrarComEmail(page, emailPasso9());
  await abrirPagina(page, fechadoAntigo, 'Reabrir fechado antigo');
  const numeroAntigo = (
    await page.getByRole('heading', { level: 1 }).locator('span').first().innerText()
  ).trim();

  await page.getByRole('button', { name: 'O problema continua' }).click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toContainText(
    'Como já se passaram mais de 7 dias desde o encerramento, vamos abrir um novo chamado ligado a este.',
  );
  await dialogo.getByLabel(TEXTO_CAMPO).fill('Depois de encerrado, o problema voltou a aparecer.');
  await dialogo.getByRole('button', { name: 'Enviar', exact: true }).click();

  // The new ticket opens: another URL, and its page points back to this one.
  await expect(page).not.toHaveURL(new RegExp(`/meus-chamados/${fechadoAntigo}$`));
  await expect(
    page.getByRole('link', { name: `Continuação do chamado ${numeroAntigo}`, exact: true }),
  ).toBeVisible();

  // The old ticket points forward to the new one.
  await page.goto(`/meus-chamados/${fechadoAntigo}`);
  await expect(page.getByRole('link', { name: /Continuado no chamado/ })).toBeVisible();
  await semRolagemHorizontal(page);
});

test('chamado resolvido mostra quantos dias úteis faltam para confirmar', async ({
  page,
}, testInfo) => {
  const { prazo } = chamadosPasso9(projeto(testInfo));
  await entrarComEmail(page, emailPasso9());
  await abrirPagina(page, prazo, 'Prazo');

  // The exact number depends on the weekday: only the pattern is checked.
  await expect(page.getByText(TEXTO_DIAS)).toBeVisible();
});

test('chamado que não está resolvido não tem o botão Confirmar', async ({ page }, testInfo) => {
  const { comentar } = chamadosPasso9(projeto(testInfo));
  await entrarComEmail(page, emailPasso9());
  await abrirPagina(page, comentar, 'Comentários');

  await expect(page.getByRole('button', { name: 'Confirmar', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'O problema continua' })).toHaveCount(0);
  await expect(page.getByText('Está funcionando?')).toHaveCount(0);
});

test('sem rolagem horizontal: em atendimento, resolvido, encerrado e com o diálogo aberto', async ({
  page,
}, testInfo) => {
  const ids = chamadosPasso9(projeto(testInfo));
  await entrarComEmail(page, emailPasso9());

  await abrirPagina(page, ids.comentar, 'Comentários');
  await semRolagemHorizontal(page);

  await abrirPagina(page, ids.prazo, 'Prazo');
  await semRolagemHorizontal(page);

  await abrirPagina(page, ids.fechadoAntigo, 'Reabrir fechado antigo');
  await semRolagemHorizontal(page);

  await abrirPagina(page, ids.prazo, 'Prazo');
  await page.getByRole('button', { name: 'O problema continua' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await semRolagemHorizontal(page);
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('quem não é dono do chamado não consegue abrir a página dele', async ({ page }, testInfo) => {
  const { comentar } = chamadosPasso9(projeto(testInfo));
  // The seeded customer of the other company (no tickets of the step 9 customer).
  await entrarComo(page, 'cliente');
  await page.goto(`/meus-chamados/${comentar}`);

  await expect(page.getByText(MSG_NAO_ENCONTRADO)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Enviar mensagem' })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(0);
});
