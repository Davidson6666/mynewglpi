// Stage 6, "Mobile" (docs/etapa-6.md, critério 16): the operation screens of the team work on a phone, at 360 and 390 px, with no
// horizontal scroll, and the main actions of a ticket are within a finger's reach (44 px high, on the first screen).
import { expect, test, type Page } from '@playwright/test';
import { credenciais, entrarComo, semRolagemHorizontal } from './apoio';

const LARGURAS = [360, 390] as const;

async function primeiroChamado(page: Page): Promise<string> {
  await page.goto('/fila');
  const link = page
    .getByRole('link', { name: /./ })
    .filter({ has: page.locator('[href^="/chamados/"]') });
  void link;
  const href = await page.locator('a[href^="/chamados/"]').first().getAttribute('href');
  expect(href).toMatch(/^\/chamados\/[0-9a-f-]{36}$/);
  return href as string;
}

for (const largura of LARGURAS) {
  test(`o técnico no celular (${largura} px): fila, chamado, ficha da máquina, artigos e relatórios sem rolagem horizontal`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: largura, height: 780 });
    await entrarComo(page, 'tecnico');
    const chamado = await primeiroChamado(page);
    await semRolagemHorizontal(page);

    await page.goto(chamado);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await semRolagemHorizontal(page);
    // Every action of the ticket is a finger-sized target and the first ones are on the first screen.
    const botoesDoTopo = page.getByRole('button', {
      name: /^(Assumir|Resolver|Pausar|Urgência|Agendar visita|Atribuir)$/,
    });
    const n = await botoesDoTopo.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const caixa = await botoesDoTopo.nth(i).boundingBox();
      expect(caixa, `botão ${i}`).not.toBeNull();
      expect(caixa!.height, `botão ${i} (altura)`).toBeGreaterThanOrEqual(43.5);
    }
    await expect(botoesDoTopo.first()).toBeInViewport();

    await page.goto(`/maquinas/${credenciais().maquinaId}`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await semRolagemHorizontal(page);

    for (const caminho of ['/artigos', '/artigos/novo', '/relatorios']) {
      await page.goto(caminho);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await semRolagemHorizontal(page);
    }
  });

  test(`o gestor no celular (${largura} px): painel, relatórios e equipamentos sem rolagem horizontal`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: largura, height: 780 });
    await entrarComo(page, 'gestor');
    await page.goto('/painel');
    await expect(
      page.getByRole('region', { name: 'Fila geral, do maior risco para o menor' }),
    ).toBeVisible();
    await semRolagemHorizontal(page);
    const chamado = await primeiroChamado(page);
    await page.goto(chamado);
    const secao = page.getByRole('region', { name: 'Equipamentos do cliente na loja' });
    await secao.getByRole('button', { name: 'Registrar entrada' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Registrar entrada de equipamento' }),
    ).toBeVisible();
    await semRolagemHorizontal(page);
    await page.keyboard.press('Escape');
    await page.goto('/relatorios');
    await page.getByLabel('Relatório', { exact: true }).selectOption('sla');
    await page.getByLabel('De', { exact: true }).fill('2026-01-01');
    await page.getByLabel('Até', { exact: true }).fill('2026-12-31');
    await page.getByRole('button', { name: 'Ver relatório' }).click();
    await expect(page.getByRole('article', { name: 'Cumprimento do SLA' })).toBeVisible();
    await semRolagemHorizontal(page);
  });
}
