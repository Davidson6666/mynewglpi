// The Windows tweaks in a real browser (2026-11-19; docs/superpowers/plans/2026-11-19-ajustes-do-windows-fase-1.md, Task 8): the manager
// opens the tab "Ajustes" of an online machine, sees the eight tweaks with their state, applies one and the request is sent. Both projects
// (celular and desktop); no horizontal scroll.
import { AJUSTES, ROTULO_AJUSTE } from '@glpi/shared';
import { expect, test } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

test('o gestor vê os ajustes da máquina e pede para aplicar um', async ({ page }, info) => {
  test.setTimeout(90_000); // long on purpose: 60 labels, a batch and the machine answering in turn
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Ajustes');
  const origin = new URL(page.url()).origin;
  const detalhe = (await (await page.request.get(`/api/clientes/${cliente.id}`)).json()) as {
    unidades: { id: string }[];
  };
  const nome = `PC-AJUSTES-${info.project.name}`;
  const m = await page.request.post('/api/maquinas', {
    data: { clienteId: cliente.id, unidadeId: detalhe.unidades[0]!.id, nome },
    headers: { origin },
  });
  expect(m.status(), await m.text()).toBe(201);
  const maquinaId = ((await m.json()) as { id: string }).id;

  // An agent answers for the machine, so it is online.
  const gerado = await page.request.post(`/api/maquinas/${maquinaId}/agente/codigo`, { data: {}, headers: { origin } });
  const { codigo } = (await gerado.json()) as { codigo: string };
  const impressao = (info.project.name === 'celular' ? 'c' : 'd').repeat(64);
  const reg = await page.request.post('/api/agente/registrar', { data: { codigo, impressao, versao: '0.26.0' } });
  expect(reg.status(), await reg.text()).toBe(201);
  const { token } = (await reg.json()) as { token: string };
  const bat = await page.request.post('/api/agente/batimento', {
    headers: { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao },
    data: { versao: '0.26.0' },
  });
  expect(bat.status(), await bat.text()).toBe(200);
  const ativar = await page.request.put(`/api/clientes/${cliente.id}/acoes-remotas`, {
    data: { ativas: true },
    headers: { origin },
  });
  expect(ativar.status(), await ativar.text()).toBeLessThan(300);

  await page.goto(`/maquinas/${maquinaId}`);
  await page.getByRole('tab', { name: 'Ajustes' }).click();
  // Every tweak of the catalog is on the screen (one reading of the page, not 60 waits).
  await expect(page.getByRole('checkbox')).toHaveCount(AJUSTES.length);
  const corpo = await page.locator('body').innerText();
  for (const id of AJUSTES) expect(corpo, id).toContain(ROTULO_AJUSTE[id]);
  await expect(page.getByText('Sem leitura').first()).toBeVisible();
  await semRolagemHorizontal(page);

  // What has no way back (OneDrive): marking it blocks the undo, and the confirmation warns before anything is sent. Cancel sends nothing.
  await page.getByRole('checkbox', { name: ROTULO_AJUSTE.onedrive_remover }).check();
  await expect(page.getByRole('button', { name: 'Undo Selected Tweaks' })).toBeDisabled();
  await expect(page.getByText('há item sem desfazer')).toBeVisible();
  await page.getByRole('button', { name: 'Run Tweaks' }).click();
  const aviso = page.getByRole('dialog');
  await expect(aviso).toContainText('Não tem volta');
  await expect(aviso).toContainText(ROTULO_AJUSTE.onedrive_remover);
  await semRolagemHorizontal(page);
  await aviso.getByRole('button', { name: 'Cancelar' }).click();
  await page.getByRole('checkbox', { name: ROTULO_AJUSTE.onedrive_remover }).uncheck();
  await expect(page.getByRole('button', { name: 'Undo Selected Tweaks' })).toBeDisabled(); // nothing marked

  // One tweak ticked and run (the batch screen, 2026-11-21; the batch itself is proven in ajustes-em-lote.spec.ts).
  await page.getByRole('checkbox', { name: ROTULO_AJUSTE.indexacao_desligar }).check();
  await page.getByRole('button', { name: 'Run Tweaks' }).click();
  await expect(page.getByRole('dialog')).toContainText(ROTULO_AJUSTE.indexacao_desligar);
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText(/Enviando 0 de 1/)).toBeVisible();
  await semRolagemHorizontal(page);
});
