import { expect, test } from '@playwright/test';
import { credenciais, entrarComo, semRolagemHorizontal } from './apoio';

// Stage 2 through the UI. Every screen is also checked for horizontal scroll (criterion 14);
// the "celular" project runs these at phone width.

test('gestor registers a customer, unit, sector and machine', async ({ page }, info) => {
  const sufixo = info.project.name === 'celular' ? 'CEL' : 'DSK';
  await entrarComo(page, 'gestor');
  await page
    .getByRole('navigation', { name: 'Cadastros' })
    .getByRole('link', { name: 'Clientes' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Clientes' })).toBeVisible();
  await semRolagemHorizontal(page);

  await page.getByRole('button', { name: 'Novo cliente' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Novo cliente' });
  await dialogo.getByLabel('Código do cliente').fill(`clin-${sufixo}`);
  await dialogo.getByLabel('Razão social ou nome').fill(`Clínica ${sufixo}`);
  await dialogo.getByLabel('CNPJ').fill('11222333000182');
  await expect(dialogo.getByLabel('CNPJ')).toHaveValue('11.222.333/0001-82');
  await semRolagemHorizontal(page);
  await dialogo.getByRole('button', { name: 'Cadastrar cliente' }).click();
  // Criterion 11 through the UI: invalid check digit.
  await expect(dialogo.getByText('CNPJ inválido. Confira os números.')).toBeVisible();
  await dialogo.getByLabel('CNPJ').fill(sufixo === 'CEL' ? '11222333000181' : '');
  await dialogo.getByRole('button', { name: 'Cadastrar cliente' }).click();

  await expect(page.getByRole('heading', { level: 1, name: `Clínica ${sufixo}` })).toBeVisible();
  await expect(page.getByText(`CLIN-${sufixo}`)).toBeVisible();
  await semRolagemHorizontal(page);

  await page.getByRole('tab', { name: 'Unidades e setores' }).click();
  await page.getByRole('button', { name: 'Nova unidade' }).click();
  await page.getByRole('dialog', { name: 'Nova unidade' }).getByLabel('Nome').fill('Matriz');
  await page.getByRole('button', { name: 'Cadastrar unidade' }).click();
  await expect(page.getByText('0 máquinas ativas')).toBeVisible();

  await page.getByRole('button', { name: 'Novo setor' }).click();
  await page
    .getByRole('dialog', { name: 'Novo setor' })
    .getByLabel('Nome do setor')
    .fill('Financeiro');
  await page.getByRole('button', { name: 'Cadastrar setor' }).click();
  await expect(page.getByText('Financeiro', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Máquinas' }).click();
  await page.getByRole('button', { name: 'Nova máquina' }).click();
  const dm = page.getByRole('dialog', { name: 'Nova máquina' });
  await dm.getByLabel('Nome').fill(`FIN-${sufixo}`);
  await dm.getByLabel('Unidade').selectOption({ label: 'Matriz' });
  await dm.getByLabel('Setor').selectOption({ label: 'Financeiro' });
  await dm.getByLabel('Usuário atual').fill('joana');
  await dm.getByLabel('ID do AnyDesk').fill('987 654 321');
  await dm.getByLabel('Patrimônio').fill(`PAT-${sufixo}`);
  await semRolagemHorizontal(page);
  await dm.getByRole('button', { name: 'Cadastrar máquina' }).click();

  await expect(page.getByRole('heading', { level: 1, name: `FIN-${sufixo}` })).toBeVisible();
  await semRolagemHorizontal(page);
});

test('machine record: tabs, AnyDesk copy, no remote connection button', async ({ page }) => {
  await entrarComo(page, 'tecnico');
  await page.goto(`/maquinas/${credenciais().maquinaId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'RECEPCAO-01' })).toBeVisible();
  await expect(page.getByText('Sem agente').first()).toBeVisible();
  // Criterion 12: no remote connection in stage 2.
  await expect(page.getByRole('button', { name: /conectar/i })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /conectar/i })).toHaveCount(0);
  await semRolagemHorizontal(page);

  const abas = page.getByRole('tablist', { name: 'Ficha da máquina' });
  await abas.getByRole('tab', { name: 'Visão geral' }).click();
  // Stage 3: the ID is hidden until revealed (each reveal is audited).
  await expect(page.getByText('123456789')).toHaveCount(0);
  await page.getByRole('button', { name: 'Mostrar ID' }).click();
  await expect(page.getByText('123456789')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copiar ID do AnyDesk' })).toBeVisible();
  await semRolagemHorizontal(page);

  await abas.getByRole('tab', { name: 'Chamados' }).click();
  await expect(
    page.getByRole('tabpanel').getByRole('button', { name: 'Abrir chamado' }),
  ).toBeVisible();

  await abas.getByRole('tab', { name: 'Histórico' }).click();
  await expect(page.getByText('Máquina cadastrada')).toBeVisible();
  await semRolagemHorizontal(page);
});

test('technician edits only operational fields and the change appears in the history', async ({
  page,
}, info) => {
  const novoUsuario = `pedro.${info.project.name}`;
  await entrarComo(page, 'tecnico');
  await page.goto(`/maquinas/${credenciais().maquinaId}`);
  await page.getByRole('button', { name: 'Editar' }).click();
  const d = page.getByRole('dialog', { name: 'Editar máquina' });
  await expect(d.getByLabel('Patrimônio')).toHaveCount(0);
  await expect(d.getByLabel('Nome', { exact: true })).toHaveCount(0);
  await semRolagemHorizontal(page);
  await d.getByLabel('Usuário atual').fill(novoUsuario);
  await d.getByRole('button', { name: 'Salvar alterações' }).click();
  await expect(d).toBeHidden();
  await page.getByRole('tab', { name: 'Histórico' }).click();
  await expect(page.getByText('Troca de usuário').first()).toBeVisible();
  await expect(page.getByText(`→ ${novoUsuario}`)).toBeVisible();
});

test('global search: outside the portfolio and by AnyDesk ID', async ({ page }) => {
  await entrarComo(page, 'tecnico');
  const busca = page.getByRole('searchbox', { name: 'Buscar' });
  const resultados = page.getByRole('region', { name: 'Resultados da busca' });

  // "-01" matches machines of both customers; only the portfolio one may show up.
  await busca.fill('-01');
  await expect(resultados.getByRole('link', { name: /RECEPCAO-01/ })).toBeVisible();
  // Criterion 8: the other customer's machine never shows up.
  await expect(resultados.getByText('ADVOCACIA-01')).toHaveCount(0);
  await semRolagemHorizontal(page);

  await busca.fill('123 456');
  await expect(resultados.getByText('dado sensível')).toBeVisible();
  await expect(resultados).not.toContainText('123456789');

  await resultados.getByRole('link', { name: /RECEPCAO-01/ }).click();
  await expect(page).toHaveURL(`/maquinas/${credenciais().maquinaId}`);
  await expect(resultados).toBeHidden();
});

test('portfolio and import screens', async ({ page }, info) => {
  await entrarComo(page, 'gestor');
  await page.goto('/carteira');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Carteira dos técnicos' }),
  ).toBeVisible();
  await expect(page.getByText('Hospital Exemplo (fictício)')).toBeVisible();
  await semRolagemHorizontal(page);

  await page.goto('/importar');
  await expect(page.getByRole('heading', { level: 1, name: 'Importar planilha' })).toBeVisible();
  await semRolagemHorizontal(page);
  await page.getByLabel('O que você vai importar?').selectOption('unidades');
  const unidade = `Filial ${info.project.name}`;
  await page.getByLabel('Planilha (CSV ou Excel)').setInputFiles({
    name: 'unidades.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`codigo_cliente;nome\nHOSP-EX;${unidade}\nNAO-EXISTE;Outra\n`),
  });
  await page.getByRole('button', { name: 'Ver prévia' }).click();
  await expect(page.getByText('Nada foi gravado ainda.')).toBeVisible();
  await expect(page.getByText('codigo_cliente: cliente NAO-EXISTE não encontrado.')).toBeVisible();
  await semRolagemHorizontal(page);
  await page.getByRole('button', { name: 'Importar 1 linha' }).click();
  await expect(page.getByText('1 linha importada; 1 com erro ficaram de fora.')).toBeVisible();

  await page.goto(`/clientes/${credenciais().clienteId}`);
  await expect(page.getByText(unidade, { exact: true })).toBeVisible();
  await semRolagemHorizontal(page);
});

test('a unit with active machines cannot be deactivated (shows the machines)', async ({ page }) => {
  await entrarComo(page, 'gestor');
  await page.goto(`/clientes/${credenciais().clienteId}`);
  await page.getByRole('tab', { name: 'Unidades e setores' }).click();
  const matriz = page
    .getByRole('listitem')
    .filter({ hasText: 'Hospital Exemplo (fictício) - Matriz' })
    .first();
  await matriz.getByRole('button', { name: 'Desativar' }).first().click();
  const d = page.getByRole('dialog');
  await d.getByRole('button', { name: 'Desativar' }).click();
  await expect(d.getByText(/ainda tem máquinas ativas/)).toBeVisible();
  await expect(d.getByRole('link', { name: 'RECEPCAO-01' })).toBeVisible();
  await semRolagemHorizontal(page);
});

test('customer user does not reach team records screens', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await expect(page.getByRole('navigation', { name: 'Cadastros' })).toHaveCount(0);
  await page.goto('/clientes');
  await expect(page).toHaveURL('/meus-chamados');
});
