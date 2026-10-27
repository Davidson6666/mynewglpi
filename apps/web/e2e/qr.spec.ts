// Stage 6: the QR code of a machine in a real browser (celular and desktop). The team makes the code on the machine's record; scanning it
// (opening its address) asks for the login first and then opens the machine; a new code stops the old one; a person who may not see the
// machine gets the same answer as for a code that never existed.
import { expect, test, type Page } from '@playwright/test';
import { codigoTotp, credenciais, entrarComo, semRolagemHorizontal } from './apoio';

/** Signs in on the login screen the person was sent to (without going to /entrar first). */
async function entrarNaTelaDeLogin(page: Page, perfil: 'gestor' | 'cliente') {
  const c = credenciais();
  const u = c.usuarios[perfil];
  await page.getByLabel('E-mail').fill(u.email);
  await page.getByLabel('Senha', { exact: true }).fill(c.senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  if (u.segredo) {
    await page.getByLabel('Código').fill(codigoTotp(u.segredo, u.email));
    await page.getByRole('button', { name: 'Confirmar código' }).click();
  }
}

test('gerar o QR code na ficha, abrir o endereço sem login pede o login e depois abre a máquina; um código novo para o antigo', async ({
  page,
}) => {
  const { maquinaId } = credenciais();
  await entrarComo(page, 'gestor');
  await page.goto(`/maquinas/${maquinaId}`);
  const qr = page.getByRole('region', { name: 'QR code da máquina' });
  // The machine is shared by the two projects: it may already have a code from the other one.
  await expect(qr).toContainText(/ainda não tem QR code|Versão \d/);
  if (await qr.getByRole('button', { name: 'Gerar QR code' }).count()) {
    await qr.getByRole('button', { name: 'Gerar QR code' }).click();
  }
  await expect(qr).toContainText(/Versão \d/);
  const endereco = (await qr.locator('span.font-mono').first().innerText()).trim();
  expect(endereco).toMatch(/\/m\/[A-Za-z0-9_-]{22}$/);
  // The text holds nothing but the address and the random code.
  expect(endereco).not.toContain(maquinaId);
  // The drawing is on the screen, big enough to scan, and the label can be printed.
  const desenho = qr.getByRole('img', { name: 'Desenho do QR code' });
  await expect(desenho).toBeVisible();
  expect((await desenho.boundingBox())!.width).toBeGreaterThan(120);
  await expect(qr.getByRole('button', { name: 'Imprimir etiqueta' })).toBeVisible();
  await semRolagemHorizontal(page);

  // Scanning it, signed out: the login comes first, and the machine opens after it.
  await page.context().clearCookies();
  const caminho = new URL(endereco).pathname;
  await page.goto(caminho);
  await expect(page).toHaveURL(/\/entrar\?volta=/);
  await entrarNaTelaDeLogin(page, 'gestor');
  await expect(page).toHaveURL(new RegExp(`/maquinas/${maquinaId}$`));
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();

  // A new code: asks first, and the printed one stops working.
  const qr2 = page.getByRole('region', { name: 'QR code da máquina' });
  await qr2.getByRole('button', { name: 'Gerar um código novo' }).click();
  await page
    .getByRole('dialog', { name: 'Gerar um código novo?' })
    .getByRole('button', { name: 'Gerar código novo' })
    .click();
  await expect(qr2).not.toContainText(endereco);
  await page.goto(caminho);
  await expect(page.getByRole('heading', { name: 'Máquina não encontrada' })).toBeVisible();
  await expect(
    page.getByText('Este código não abre nenhuma máquina para a sua conta.'),
  ).toBeVisible();
  await semRolagemHorizontal(page);
});

test('o cliente que pode ver a máquina cai na página dela no portal; um código que não existe dá "não encontrada"', async ({
  page,
}) => {
  const { maquinaId } = credenciais();
  await entrarComo(page, 'gestor');
  await page.goto(`/maquinas/${maquinaId}`);
  const qr = page.getByRole('region', { name: 'QR code da máquina' });
  if (await qr.getByRole('button', { name: 'Gerar QR code' }).count()) {
    await qr.getByRole('button', { name: 'Gerar QR code' }).click();
  }
  await expect(qr).toContainText(/Versão \d/);
  const endereco = (await qr.locator('span.font-mono').first().innerText()).trim();
  const caminho = new URL(endereco).pathname;

  await page.context().clearCookies();
  await page.goto(caminho);
  await entrarNaTelaDeLogin(page, 'cliente');
  await expect(page).toHaveURL(new RegExp(`/minhas-maquinas/${maquinaId}$`));

  await page.goto('/m/AAAAAAAAAAAAAAAAAAAAAA');
  await expect(page.getByRole('heading', { name: 'Máquina não encontrada' })).toBeVisible();
});
