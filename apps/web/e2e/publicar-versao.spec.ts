// Publishing a signed agent release from "Versões do agente" in a real browser (2026-11-05): the administrator picks the three files
// that the signing command left, the server checks the signature, and the version shows in the list WITHOUT being offered. A file
// signed by an unknown key is refused with a plain message. Both projects (celular and desktop); each run uses its own version.
import { generateKeyPairSync, sign } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { PREFIXO_ASSINATURA_MANIFESTO } from '@glpi/shared';
import { entrarComo, semRolagemHorizontal } from './apoio';
import { assinarParaTesteE2E } from './chave-teste-e2e';

async function abrir(page: Page) {
  await page.getByRole('banner').locator('summary:not([aria-label])').click();
  await page.getByRole('link', { name: 'Versões do agente' }).click();
  await expect(page.getByRole('heading', { name: 'Versões do agente', level: 1 })).toBeVisible();
}

/** A version number no other run has used (each part has at most 4 digits). */
function versaoNova(projeto: string): string {
  const s = Math.floor(Date.now() / 1000);
  return `${projeto === 'celular' ? 8 : 9}.${Math.floor(s / 10000) % 10000}.${s % 10000}`;
}

async function escolherArquivos(
  page: Page,
  programa: Buffer,
  manifesto: string,
  assinatura: string,
) {
  const bloco = page.getByRole('region', { name: 'Publicar versão' });
  await bloco
    .getByLabel('Programa (agente.exe)')
    .setInputFiles({ name: 'agente.exe', mimeType: 'application/octet-stream', buffer: programa });
  await bloco
    .getByLabel('Manifesto (manifesto.json)')
    .setInputFiles({
      name: 'manifesto.json',
      mimeType: 'application/json',
      buffer: Buffer.from(manifesto),
    });
  await bloco
    .getByLabel('Assinatura (manifesto.sig)')
    .setInputFiles({
      name: 'manifesto.sig',
      mimeType: 'text/plain',
      buffer: Buffer.from(assinatura),
    });
  await bloco.getByRole('button', { name: 'Publicar versão' }).click();
  return bloco;
}

test('o administrador publica uma versão assinada e ela entra na lista sem ser oferecida', async ({
  page,
}, info) => {
  const versao = versaoNova(info.project.name);
  const programa = Buffer.from(`programa-de-teste-${versao}-`.repeat(400));
  await entrarComo(page, 'admin');
  await abrir(page);
  await semRolagemHorizontal(page);

  // An unknown key: refused, nothing listed.
  const estranha = generateKeyPairSync('ed25519').privateKey;
  const certo = assinarParaTesteE2E(programa, versao);
  const falsa = sign(
    null,
    Buffer.from(PREFIXO_ASSINATURA_MANIFESTO + certo.manifesto),
    estranha,
  ).toString('base64');
  let bloco = await escolherArquivos(page, programa, certo.manifesto, falsa);
  await expect(bloco.getByText(/A assinatura não confere com as chaves do sistema/)).toBeVisible();
  await expect(page.getByText(versao, { exact: true })).toHaveCount(0);

  // The real signature: published, listed, and the offer did not change.
  const ofertaAntes = await page
    .getByRole('heading', { name: 'Situação' })
    .locator('..')
    .innerText();
  bloco = await escolherArquivos(page, programa, certo.manifesto, certo.assinatura);
  await expect(
    bloco.getByText(`Versão ${versao} publicada. Ela ainda não é oferecida às máquinas.`),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Versões publicadas' }).getByText(versao, { exact: true }),
  ).toBeVisible();
  expect(await page.getByRole('heading', { name: 'Situação' }).locator('..').innerText()).toBe(
    ofertaAntes,
  );
  await semRolagemHorizontal(page);

  // The same version again: refused with a plain message.
  bloco = await escolherArquivos(page, programa, certo.manifesto, certo.assinatura);
  await expect(
    bloco.getByText(`A versão ${versao} já foi publicada.`, { exact: false }),
  ).toBeVisible();
});

test('quem não é administrador não chega à tela de versões', async ({ page }) => {
  await entrarComo(page, 'gestor');
  await page.goto('/configuracoes/agente');
  await expect(page.getByRole('region', { name: 'Publicar versão' })).toHaveCount(0);
});
