// The Windows tweaks in a real browser (2026-11-19; docs/superpowers/plans/2026-11-19-ajustes-do-windows-fase-1.md, Task 8): the manager
// opens the tab "Ajustes" of an online machine, sees the eight tweaks with their state, applies one and the request is sent. Both projects
// (celular and desktop); no horizontal scroll.
import { AJUSTES_FASE_1, ROTULO_AJUSTE } from '@glpi/shared';
import { expect, test } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

test('o gestor vê os ajustes da máquina e pede para aplicar um', async ({ page }, info) => {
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
  for (const id of AJUSTES_FASE_1) {
    await expect(page.getByText(ROTULO_AJUSTE[id], { exact: true })).toBeVisible();
  }
  await expect(page.getByText('Sem leitura').first()).toBeVisible();
  await semRolagemHorizontal(page);

  // One tweak ticked and run (the batch screen, 2026-11-21; the batch itself is proven in ajustes-em-lote.spec.ts).
  await page.getByRole('checkbox', { name: ROTULO_AJUSTE.indexacao_desligar }).check();
  await page.getByRole('button', { name: 'Run Tweaks' }).click();
  await expect(page.getByRole('dialog')).toContainText(ROTULO_AJUSTE.indexacao_desligar);
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText(/Enviando 0 de 1/)).toBeVisible();
  await semRolagemHorizontal(page);
});
