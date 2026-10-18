// Step 8, second caveat closed in step 14 (docs/etapa-4.md): the "Contato para retorno" the customer
// types on the form reaches the TEAM's ticket page, in a real browser. Runs in "celular" and
// "desktop". It uses the customer that has its own company (the one of the step 13 conflict test),
// because the shared customer is at the limit of 20 tickets an hour in a full run.
import { expect, test } from '@playwright/test';
import { dadosPasso13, entrarComEmail, entrarComo } from './apoio';

test('o contato para retorno digitado pelo cliente aparece na tela do chamado da equipe', async ({
  browser,
}, testInfo) => {
  const projeto = testInfo.project.name;
  const cliente = dadosPasso13(projeto).abertura409;
  const titulo = `Contato de retorno [${projeto}]`;
  const contato = '(11) 95555-4444';

  // The customer opens a ticket and fills "Contato para retorno".
  const ctxCliente = await browser.newContext();
  const paginaCliente = await ctxCliente.newPage();
  await entrarComEmail(paginaCliente, cliente.email);
  await paginaCliente.goto('/meus-chamados/novo');
  await expect(
    paginaCliente.getByRole('heading', { level: 1, name: 'Abrir chamado' }),
  ).toBeVisible();
  await paginaCliente.getByRole('radio', { name: /Médio|Normal/ }).check();
  await paginaCliente.getByLabel('Título curto').fill(titulo);
  await paginaCliente.getByLabel('Descrição').fill('Preciso que liguem para este número.');
  await paginaCliente.getByLabel('Outro telefone ou ramal').fill(contato);
  await paginaCliente.getByRole('button', { name: 'Enviar chamado' }).click();
  await expect(
    paginaCliente.getByRole('heading', { level: 1, name: 'Recebemos o seu chamado' }),
  ).toBeVisible();
  const href = await paginaCliente
    .getByRole('link', { name: 'Ver o chamado' })
    .getAttribute('href');
  const id = /\/meus-chamados\/([0-9a-f-]{36})$/.exec(href ?? '')?.[1];
  expect(id, 'the confirmation links to the ticket').toBeTruthy();
  await ctxCliente.close();

  // The store manager opens the same ticket on the team screen and reads the line.
  const ctxEquipe = await browser.newContext();
  const paginaEquipe = await ctxEquipe.newPage();
  await entrarComo(paginaEquipe, 'gestor');
  await paginaEquipe.goto(`/chamados/${id}`);
  await expect(
    paginaEquipe.getByRole('heading', { name: new RegExp(titulo.replace(/[[\]]/g, '\\$&')) }),
  ).toBeVisible();
  // The field is a term/description pair: the label, and right after it the number typed.
  const rotulo = paginaEquipe.getByText('Contato para retorno', { exact: true });
  await expect(rotulo).toBeVisible();
  await expect(paginaEquipe.locator('dt:has-text("Contato para retorno") + dd')).toHaveText(
    contato,
  );
  await ctxEquipe.close();
});
