import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { credenciais, entrarComo } from './apoio';

// Screenshots for criterion 16 of docs/etapa-6.md (360 and 390 px). Only on demand, so normal runs stay fast and do not rewrite files:
//   CAPTURAS=1 pnpm --filter @glpi/web exec playwright test etapa6-capturas --project=celular
// The data is the fictitious e2e seed (e2e/seed-portal.ts).
test.skip(!process.env.CAPTURAS, 'run with CAPTURAS=1');

const PASTA = fileURLToPath(new URL('../../../docs/capturas/etapa-6/', import.meta.url));
const LARGURAS = [360, 390] as const;

test('stage 6 screens at 360 and 390 px', async ({ page }) => {
  mkdirSync(PASTA, { recursive: true });
  const foto = async (nome: string, largura: number) =>
    page.screenshot({ path: `${PASTA}${nome}-${largura}.png`, animations: 'disabled' });

  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 780 });
    await page.context().clearCookies();
    await entrarComo(page, 'gestor');

    await page.goto('/painel');
    await expect(
      page.getByRole('region', { name: 'Fila geral, do maior risco para o menor' }),
    ).toBeVisible();
    await foto('painel-gestor', largura);

    await page.goto('/relatorios');
    await page.getByLabel('Relatório', { exact: true }).selectOption('sla');
    await page.getByLabel('De', { exact: true }).fill('2026-01-01');
    await page.getByLabel('Até', { exact: true }).fill('2026-12-31');
    await page.getByRole('button', { name: 'Ver relatório' }).click();
    await expect(page.getByRole('article', { name: 'Cumprimento do SLA' })).toBeVisible();
    await foto('relatorio-sla', largura);

    await page.goto('/artigos');
    await expect(
      page.getByRole('heading', { name: 'Base de conhecimento', level: 1 }),
    ).toBeVisible();
    await foto('artigos', largura);

    await page.goto('/artigos/novo');
    await expect(page.getByRole('heading', { name: 'Novo artigo', level: 1 })).toBeVisible();
    await foto('artigo-novo', largura);

    await page.goto(`/maquinas/${credenciais().maquinaId}`);
    await expect(page.getByRole('region', { name: 'QR code da máquina' })).toBeVisible();
    const qr = page.getByRole('region', { name: 'QR code da máquina' });
    if (await qr.getByRole('button', { name: 'Gerar QR code' }).count()) {
      await qr.getByRole('button', { name: 'Gerar QR code' }).click();
    }
    await expect(qr.getByRole('img', { name: 'Desenho do QR code' })).toBeVisible();
    await qr.scrollIntoViewIfNeeded();
    await foto('ficha-da-maquina-qr', largura);

    await page.goto('/fila');
    const href = await page.locator('a[href^="/chamados/"]').first().getAttribute('href');
    await page.goto(href as string);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await foto('chamado', largura);
    await page
      .getByRole('region', { name: 'Equipamentos do cliente na loja' })
      .getByRole('button', { name: 'Registrar entrada' })
      .click();
    await expect(
      page.getByRole('dialog', { name: 'Registrar entrada de equipamento' }),
    ).toBeVisible();
    await foto('equipamento-entrada', largura);
  }
});
