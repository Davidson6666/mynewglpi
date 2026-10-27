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
  await dialogo.getByRole('button', { name: 'Criar convite' }).click();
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

// With e-mail off (CONVITE_LINK_NA_TELA) the server answers the invitation with a link instead of sending it. The server rule is covered by
// the API test (convite-link-na-tela.test.ts); here the screen is checked with that answer.
test('com o e-mail desligado, o convite mostra o link uma vez, com aviso, e ele some ao fechar', async ({
  page,
}) => {
  const link = 'https://exemplo.test/convite#token=TOKEN-DE-TESTE-AAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  await page.route('**/api/usuarios', async (rota) => {
    if (rota.request().method() !== 'POST') return rota.continue();
    return rota.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        id: '00000000-0000-4000-8000-000000000001',
        email: 'pessoa@e2e.local',
        expiraEm: new Date(Date.now() + 72 * 3_600_000).toISOString(),
        link,
      }),
    });
  });
  await entrarComo(page, 'admin');
  await page.getByRole('button', { name: 'Convidar usuário' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Convidar usuário' });
  await dialogo.getByLabel('E-mail').fill('pessoa@e2e.local');
  await dialogo.getByLabel('Perfil').selectOption({ label: 'Cliente' });
  await dialogo.getByLabel('Cliente').selectOption({ label: 'Hospital Exemplo (fictício)' });
  await dialogo.getByRole('button', { name: 'Criar convite' }).click();

  const aviso = page.getByRole('dialog', { name: 'Link do convite' });
  await expect(aviso).toBeVisible();
  await expect(aviso).toContainText('pessoa@e2e.local');
  await expect(aviso).toContainText('nenhum e-mail foi enviado');
  await expect(aviso).toContainText(link);
  await expect(aviso).toContainText('só agora');
  await expect(aviso.getByRole('button', { name: 'Copiar o link do convite' })).toBeVisible();
  await semRolagemHorizontal(page);
  // No "sent" message: nothing was sent.
  await expect(page.getByText('Convite enviado para')).toHaveCount(0);

  await aviso.getByRole('button', { name: 'Já copiei, fechar' }).click();
  await expect(aviso).toHaveCount(0);
  await expect(page.getByText('#token=')).toHaveCount(0);
});
