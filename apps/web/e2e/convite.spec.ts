import { expect, test } from '@playwright/test';
import { entrarComo, semRolagemHorizontal } from './apoio';

// Full invitation flow through the UI, reading the e-mail from Mailpit (dev SMTP sink).
const MAILPIT = 'http://127.0.0.1:8025/api/v1';

test('admin invites a customer user who creates an account and signs in', async ({
  page,
  request,
}, info) => {
  const email = `convidado-${info.project.name}-${Date.now()}@e2e.local`;
  await entrarComo(page, 'admin');
  await page.getByRole('button', { name: 'Convidar usuário' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Convidar usuário' });
  await dialogo.getByLabel('E-mail').fill(email);
  await dialogo.getByLabel('Perfil').selectOption({ label: 'Cliente' });
  await dialogo.getByLabel('Cliente').selectOption({ label: 'Hospital Exemplo (fictício)' });
  await dialogo.getByRole('button', { name: 'Enviar convite' }).click();
  await expect(page.getByText(`Convite enviado para ${email}.`)).toBeVisible();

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

  await page.context().clearCookies();
  await page.goto(link!);
  await expect(page.getByRole('heading', { name: 'Criar sua conta' })).toBeVisible();
  await expect(page).toHaveURL(/\/convite$/); // token removed from the address bar
  await semRolagemHorizontal(page);
  await page.getByLabel('Nome').fill('Pessoa Convidada');
  await page.getByLabel('Senha', { exact: true }).fill('uma-senha-bem-longa-123');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByRole('heading', { name: 'Conta criada' })).toBeVisible();

  await page.getByRole('link', { name: 'Entrar' }).click();
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('uma-senha-bem-longa-123');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL('/meus-chamados');

  // Single use: the same link no longer works.
  await page.goto(link!);
  await expect(page.getByRole('alert')).toContainText('expirou ou já foi usado');
});
