import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { entrarComo, semRolagemHorizontal } from './apoio';

// Screenshots for criterion 24 of docs/etapa-4.md (360 px and 390 px, no horizontal scroll).
// Only on demand, so normal runs stay fast and do not rewrite files:
//   CAPTURAS=1 pnpm --filter @glpi/web exec playwright test portal-capturas --project=desktop
// The data is the fictitious e2e seed (e2e/seed-portal.ts).
test.skip(!process.env.CAPTURAS, 'run with CAPTURAS=1');

const PASTA = fileURLToPath(new URL('../../../docs/capturas/etapa-4-passo-7/', import.meta.url));
const LARGURAS = [360, 390] as const;

test('portal screens at 360 and 390 px', async ({ page }) => {
  mkdirSync(PASTA, { recursive: true });
  await entrarComo(page, 'cliente');

  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 800 });
    const tirar = async (nome: string) => {
      await semRolagemHorizontal(page);
      await page.screenshot({ path: `${PASTA}${nome}-${largura}.png`, fullPage: true });
    };

    await page.goto('/meus-chamados');
    await expect(page.getByRole('heading', { name: 'Meus chamados', level: 1 })).toBeVisible();
    await expect(page.getByText('Precisa da sua ação').first()).toBeVisible();
    await tirar('1-inicio');

    await page.goto('/meus-chamados/todos');
    await page.getByRole('checkbox', { name: 'Mostrar encerrados' }).click();
    await expect(page.getByRole('link', { name: /Encerrado/ }).first()).toBeVisible();
    await tirar('2-lista');

    for (const [nome, texto] of [
      ['3-detalhe-com-tecnico-e-conversa', /Impressora da recepção/],
      ['4-detalhe-resolvido', /Resolvido\. Confirme/],
    ] as const) {
      await page.goto('/meus-chamados/todos');
      await page.getByRole('link', { name: texto }).first().click();
      await expect(page.getByText('Situação', { exact: true })).toBeVisible();
      await tirar(nome);
    }
  }
});
