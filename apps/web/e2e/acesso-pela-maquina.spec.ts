// "Criar acesso ao portal" on a name of the machine (installer e-mail + one click of the team), end to end with the real e-mail of the
// development server (Mailpit): the team writes the name with an e-mail, creates the access, the person opens the link, chooses a
// password and sees the computer of the unit in the portal. Both projects (celular and desktop).
import { expect, test } from '@playwright/test';
import { dadosPessoas, entrarComo, semRolagemHorizontal } from './apoio';

const MAILPIT = 'http://127.0.0.1:8025/api/v1';

test('a equipe cria o acesso a partir do nome do computador e a pessoa entra e vê o computador', async ({
  page,
  request,
}, info) => {
  const d = dadosPessoas(info.project.name);
  const email = `paula-${info.project.name}-${Date.now()}@e2e.local`;

  await entrarComo(page, 'admin');
  await page.goto(`/maquinas/${d.maquinaOutraId}`);
  const secao = page.getByRole('region', { name: 'Quem usa este computador' });
  await secao.getByLabel('Nome completo').fill('Paula Teste');
  await secao.getByLabel('E-mail (opcional)').fill(email.toUpperCase());
  await secao.getByRole('button', { name: 'Adicionar' }).click();
  await expect(secao.getByText('Paula Teste', { exact: true })).toBeVisible();
  // The e-mail is kept in lower case and shown to the team.
  await expect(secao).toContainText(email);
  await semRolagemHorizontal(page);

  await secao.getByRole('button', { name: 'Criar acesso ao portal para Paula Teste' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Criar acesso ao portal para Paula Teste' });
  await expect(dialogo.getByLabel('E-mail da pessoa')).toHaveValue(email);
  await expect(dialogo).toContainText('ver os computadores da unidade');
  await semRolagemHorizontal(page);
  await dialogo.getByRole('button', { name: 'Criar convite' }).click();
  await expect(page.getByText(`Convite enviado para ${email}.`)).toBeVisible();

  // The e-mail with the link arrives (Mailpit is the development mail sink).
  let texto = '';
  await expect(async () => {
    const busca = (await (
      await request.get(`${MAILPIT}/search?query=${encodeURIComponent(`to:${email}`)}`)
    ).json()) as { messages?: { ID: string }[] };
    const id = busca.messages?.[0]?.ID;
    expect(id).toBeTruthy();
    texto = ((await (await request.get(`${MAILPIT}/message/${id}`)).json()) as { Text: string })
      .Text;
  }).toPass({ timeout: 10_000 });
  const link = /http\S+\/convite#token=[\w-]+/.exec(texto)?.[0];
  expect(link).toBeTruthy();

  // The person: opens the link, chooses the password, signs in, and sees the computer of the unit.
  await page.context().clearCookies();
  await page.goto(link!);
  await page.getByLabel('Nome').fill('Paula Teste');
  await page.getByLabel('Senha', { exact: true }).fill('uma-senha-bem-longa-123');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByRole('heading', { name: 'Conta criada' })).toBeVisible();
  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('uma-senha-bem-longa-123');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL('/meus-chamados');
  await page.goto('/minhas-maquinas');
  await expect(
    page.getByRole('link', { name: new RegExp(`^${d.maquinaOutraNome}`) }),
  ).toBeVisible();
  await semRolagemHorizontal(page);

  // Back to the team: the account is there, and the name offers the one-click link by the same e-mail.
  await page.context().clearCookies();
  await entrarComo(page, 'admin');
  await page.goto(`/maquinas/${d.maquinaOutraId}`);
  const volta = page.getByRole('region', { name: 'Quem usa este computador' });
  await volta
    .getByRole('button', { name: new RegExp(`^Ligar Paula Teste à conta ${email}`) })
    .click();
  await expect(volta.getByLabel('Conta de Paula Teste no portal')).not.toHaveValue('');
  await expect(volta.getByRole('button', { name: /Ligar Paula Teste/ })).toHaveCount(0);
  await expect(
    volta.getByRole('button', { name: /Criar acesso ao portal para Paula/ }),
  ).toHaveCount(0);
});
