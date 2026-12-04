// The "Lotes" screen (front 4, 2026-12-04) in a real browser, both projects. The real flow makes a package, launches a batch on the three
// machines of the seed and cancels it, then deletes the package, so the database ends with only a cancelled batch. There is no real
// agent in the e2e: the spec checks what the queue and the database show right after the launch, never that a tweak was applied.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { AJUSTES_SEM_DESFAZER, ROTULO_AJUSTE, type LoteDeAjustes } from '@glpi/shared';
import { dadosLotes, entrarComo, semRolagemHorizontal } from './apoio';

async function abrirLotes(page: Page) {
  await page.getByRole('navigation', { name: 'Cadastros' }).getByRole('link', { name: 'Lotes' }).click();
  await expect(page.getByRole('heading', { name: 'Lotes de ajustes', level: 1 })).toBeVisible();
}

// The columns of the tweak list start closed: open them all before ticking a box.
async function abrirColunas(dialogo: Locator) {
  for (const resumo of await dialogo.locator('details > summary').all()) await resumo.click();
}

const loteDeMentira = (extra: Partial<LoteDeAjustes> = {}): LoteDeAjustes => ({
  id: '00000000-0000-4000-8000-000000000001',
  clienteId: '00000000-0000-4000-8000-000000000002',
  clienteNome: 'Cliente de mentira',
  acao: 'aplicar',
  ajustes: ['tema_escuro', 'indexacao_desligar'],
  estado: 'em_andamento',
  criadoEm: '2026-12-04T12:00:00.000Z',
  encerradoEm: null,
  contagens: { na_fila: 2, em_andamento: 1, concluida: 0, falhou: 0, pulada: 0, cancelada: 0 },
  ...extra,
});

test('sem lote nem pacote a tela diz isso, sem rolar para o lado', async ({ page }) => {
  await page.route('**/api/lotes-ajustes', (r) => r.fulfill({ json: [] }));
  await page.route('**/api/pacotes-ajustes', (r) => r.fulfill({ json: [] }));
  await entrarComo(page, 'admin');
  await abrirLotes(page);
  await expect(page.getByText('Nenhum lote ainda.')).toBeVisible();
  await expect(page.getByText('Nenhum pacote ainda.')).toBeVisible();
  await semRolagemHorizontal(page);
});

test('o administrador faz um pacote, lança um lote nas três máquinas, cancela e apaga o pacote', async ({ page }, info) => {
  const dados = dadosLotes(info.project.name);
  const nomePacote = `Pacote e2e ${info.project.name}`;
  await entrarComo(page, 'admin');
  await abrirLotes(page);
  await semRolagemHorizontal(page);

  // A general package with two simple tweaks.
  const pacotes = page.getByRole('region', { name: 'Pacotes' });
  await pacotes.getByRole('button', { name: 'Novo pacote' }).click();
  const dPacote = page.getByRole('dialog', { name: 'Novo pacote' });
  await dPacote.getByRole('button', { name: 'Salvar pacote' }).click();
  await expect(dPacote.getByText('Dê um nome ao pacote.')).toBeVisible();
  await dPacote.getByLabel('Nome do pacote').fill(nomePacote);
  await abrirColunas(dPacote);
  await dPacote.getByLabel(ROTULO_AJUSTE.tema_escuro, { exact: true }).check();
  await dPacote.getByLabel(ROTULO_AJUSTE.indexacao_desligar, { exact: true }).check();
  await semRolagemHorizontal(page);
  await dPacote.getByRole('button', { name: 'Salvar pacote' }).click();
  await expect(dPacote).toBeHidden();
  const linhaDoPacote = pacotes.getByRole('listitem').filter({ hasText: nomePacote });
  await expect(linhaDoPacote).toContainText('2 ajustes');

  // The new batch: nothing chosen yet, so it cannot be launched.
  await page.getByRole('button', { name: 'Novo lote' }).click();
  const dLote = page.getByRole('dialog', { name: 'Novo lote' });
  await expect(dLote.getByRole('button', { name: 'Lançar lote' })).toBeDisabled();
  await dLote.getByLabel('Buscar cliente').fill(dados.empresa);
  await dLote.getByRole('button', { name: dados.empresa }).click();
  await expect(dLote.getByRole('button', { name: 'Lançar lote' })).toBeDisabled();
  for (const nome of dados.maquinas) await expect(dLote.getByLabel(nome)).toBeVisible();
  await dLote.getByRole('button', { name: 'Marcar todas' }).click();
  await expect(dLote.getByText('3 máquinas marcadas')).toBeVisible();
  // Machines marked but no tweak yet: still closed.
  await expect(dLote.getByRole('button', { name: 'Lançar lote' })).toBeDisabled();
  await dLote.getByLabel('Pacote', { exact: true }).selectOption({ label: `${nomePacote} (geral)` });
  await expect(dLote.getByText('3 máquinas entram')).toBeVisible();
  await expect(dLote.getByRole('button', { name: 'Lançar lote' })).toBeEnabled();
  await semRolagemHorizontal(page);

  // A tweak that cannot be undone asks for the phrase, with the number of machines that enter.
  await dLote.getByLabel('Pacote', { exact: true }).selectOption({ label: 'Escolher ajustes soltos' });
  await abrirColunas(dLote);
  await dLote.getByLabel(ROTULO_AJUSTE[AJUSTES_SEM_DESFAZER[0]!], { exact: true }).check();
  const frase = 'sim quero aplicar em 3 máquinas';
  await expect(dLote.getByText(frase, { exact: true })).toBeVisible();
  await expect(dLote.getByRole('button', { name: 'Lançar lote' })).toBeDisabled();
  await dLote.getByLabel('Frase de confirmação').fill(frase);
  await expect(dLote.getByRole('button', { name: 'Lançar lote' })).toBeEnabled();
  await semRolagemHorizontal(page);

  // Back to the package, and launch.
  await dLote.getByLabel('Pacote', { exact: true }).selectOption({ label: `${nomePacote} (geral)` });
  await expect(dLote.getByLabel('Frase de confirmação')).toHaveCount(0);
  await dLote.getByRole('button', { name: 'Lançar lote' }).click();
  await expect(dLote).toBeHidden();

  // The batch that is still running (only it has "Cancelar lote"), so a cancelled batch of an earlier run never gets picked.
  const cartao = page
    .getByTestId('cartao-lote')
    .filter({ hasText: dados.empresa })
    .filter({ has: page.getByRole('button', { name: 'Cancelar lote' }) })
    .first();
  await expect(cartao).toBeVisible();
  for (const rotulo of ['Na fila', 'Em andamento', 'Concluídas', 'Puladas', 'Com falha']) {
    await expect(cartao.getByText(rotulo, { exact: true }).first()).toBeVisible();
  }
  await semRolagemHorizontal(page);
  await cartao.getByRole('button', { name: 'Ver máquinas' }).click();
  for (const nome of dados.maquinas) await expect(cartao.getByRole('listitem').filter({ hasText: nome })).toBeVisible();
  await expect(cartao.getByRole('button', { name: 'Refazer puladas e com falha' })).toHaveCount(0);
  await semRolagemHorizontal(page);

  // Cancelling asks first, then every machine that had not finished becomes "Cancelada".
  await cartao.getByRole('button', { name: 'Cancelar lote' }).click();
  const dCancelar = page.getByRole('dialog', { name: 'Cancelar este lote?' });
  await dCancelar.getByRole('button', { name: 'Cancelar lote' }).click();
  await expect(dCancelar).toBeHidden();
  // The newest batch of the company is now the cancelled one.
  const cancelado = page.getByTestId('cartao-lote').filter({ hasText: dados.empresa }).first();
  await expect(cancelado.getByText('Cancelado', { exact: true })).toBeVisible();
  await expect(cancelado.getByRole('listitem').filter({ hasText: 'Cancelada' })).toHaveCount(3);
  await expect(cancelado.getByRole('button', { name: 'Cancelar lote' })).toHaveCount(0);

  // Delete the package, so the next project starts clean.
  await linhaDoPacote.getByRole('button', { name: 'Apagar' }).click();
  await page.getByRole('dialog', { name: 'Apagar este pacote?' }).getByRole('button', { name: 'Apagar pacote' }).click();
  await expect(pacotes.getByRole('listitem').filter({ hasText: nomePacote })).toHaveCount(0);
  await semRolagemHorizontal(page);
});

test('o técnico vê a lista mas não tem os botões de escrever', async ({ page }) => {
  await page.route('**/api/lotes-ajustes', (r) => r.fulfill({ json: [loteDeMentira()] }));
  await entrarComo(page, 'tecnico');
  await abrirLotes(page);
  const cartao = page.getByTestId('cartao-lote');
  await expect(cartao).toContainText('Cliente de mentira');
  await expect(page.getByRole('button', { name: 'Novo lote' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Novo pacote' })).toHaveCount(0);
  await expect(cartao.getByRole('button', { name: 'Cancelar lote' })).toHaveCount(0);
  await semRolagemHorizontal(page);
});
