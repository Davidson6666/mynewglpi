// The customer sheet in a real browser (David, 2026-11-07): fill it, add a second router and a free field, save, come back, show a
// password on request, export, import the exported file back for review, and a technician who sees no password. Both projects (celular
// and desktop); no horizontal scroll.
import { expect, test, type Page } from '@playwright/test';
import { credenciais, criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

async function abrirFicha(page: Page, clienteId: string) {
  await page.goto(`/clientes/${clienteId}`);
  await page.getByRole('tab', { name: 'Ficha do cliente' }).click();
  await expect(page.getByRole('heading', { name: '1. Dados gerais do cliente' })).toBeVisible();
}

test('o gestor preenche a ficha com dois roteadores, salva, volta e mostra a senha pedindo', async ({
  page,
}) => {
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Ficha');
  await abrirFicha(page, cliente.id);

  await page.getByLabel('Inscrição estadual').fill('ISENTO');
  await page.getByLabel('Telefone principal').fill('(44) 3023-0236');
  await page.getByRole('button', { name: 'Adicionar contato' }).click();
  await page.getByLabel('Função / cargo').fill('Responsável financeiro');
  await page.getByLabel('Nome do contato').fill('Fernanda');

  await page.getByRole('button', { name: 'Adicionar ativo de rede' }).click();
  await page.getByLabel('Nome do item').first().fill('Roteador 1');
  await page.getByLabel('IP / acesso local').first().fill('192.168.0.1');
  await page.getByLabel('Senha do administrador', { exact: true }).first().fill('segredo-1');
  await page.getByRole('button', { name: 'Adicionar ativo de rede' }).click();
  await page.getByLabel('Nome do item').nth(1).fill('Roteador 2');

  await page.getByRole('button', { name: 'Adicionar campo da ficha' }).click();
  await page.getByLabel('Nome do campo').first().fill('Tel. suporte do provedor');
  await page.getByLabel('Valor', { exact: true }).first().fill('10315');
  await semRolagemHorizontal(page);

  await page.getByRole('button', { name: 'Salvar ficha' }).click();
  await expect(page.getByText('Ficha salva.')).toBeVisible();

  // Coming back: everything is there, and no password is on the page until it is asked for.
  await abrirFicha(page, cliente.id);
  await expect(page.getByLabel('Inscrição estadual')).toHaveValue('ISENTO');
  await expect(page.getByLabel('Nome do contato')).toHaveValue('Fernanda');
  await expect(page.getByLabel('Nome do item').nth(1)).toHaveValue('Roteador 2');
  await expect(page.getByLabel('Valor', { exact: true }).first()).toHaveValue('10315');
  await expect(page.getByText('•••••••• guardada')).toBeVisible();
  expect(await page.content()).not.toContain('segredo-1');
  await page.getByRole('button', { name: 'Mostrar senha do administrador' }).click();
  await expect(page.getByText('segredo-1')).toBeVisible();
  await semRolagemHorizontal(page);
});

test('exportar baixa a planilha e o PDF; importar a planilha só carrega para revisão', async ({
  page,
}) => {
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Ficha');
  await abrirFicha(page, cliente.id);
  await page.getByLabel('Inscrição estadual').fill('EXPORTADA');
  await page.getByRole('button', { name: 'Salvar ficha' }).click();
  await expect(page.getByText('Ficha salva.')).toBeVisible();

  const planilha = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar planilha' }).click();
  expect((await planilha).suggestedFilename()).toMatch(/^ficha-.*\.xlsx$/);
  const pdf = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar PDF' }).click();
  expect((await pdf).suggestedFilename()).toMatch(/^ficha-.*\.pdf$/);

  // Import: the exported file comes back as a proposal; changing a cell shows up in the form but nothing is saved.
  const xlsx = await page.request.get(`/api/clientes/${cliente.id}/ficha/exportar?formato=xlsx`);
  expect(xlsx.status()).toBe(200);
  await page.getByLabel('Inscrição estadual').fill('MUDADA SEM SALVAR');
  await page.getByLabel('Planilha da ficha').setInputFiles({
    name: 'ficha.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: await xlsx.body(),
  });
  await expect(page.getByText('Planilha carregada. Revise os dados abaixo')).toBeVisible();
  await expect(page.getByLabel('Inscrição estadual')).toHaveValue('EXPORTADA');
  await semRolagemHorizontal(page);
});

test('quem não vê senhas edita a ficha, mas não tem campo de senha nem opção de exportá-las', async ({
  page,
}) => {
  const c = credenciais();
  await entrarComo(page, 'gestor');
  const maquina = await page.request.get(`/api/maquinas/${c.maquinaId}`);
  const { clienteId } = (await maquina.json()) as { clienteId: string };
  const atual = (await (await page.request.get(`/api/clientes/${clienteId}/ficha`)).json()) as {
    atualizadoEm: string | null;
  };
  const gravou = await page.request.put(`/api/clientes/${clienteId}/ficha`, {
    headers: { origin: new URL(page.url()).origin },
    data: {
      atualizadoEm: atual.atualizadoEm,
      geral: { tecnicoResponsavel: 'Gestor' },
      contatos: [],
      ativos: [{ tipo: 'roteador', nome: 'Roteador do gestor', senha: 'so-o-gestor-ve' }],
      extras: [],
    },
  });
  expect(gravou.status()).toBe(200);

  await page.context().clearCookies();
  await entrarComo(page, 'tecnico');
  await abrirFicha(page, clienteId);
  await expect(page.getByLabel('Nome do item').first()).toHaveValue('Roteador do gestor');
  await expect(page.getByText('Guardada. Só o gestor vê.')).toBeVisible();
  await expect(page.getByLabel('Senha do administrador', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Incluir as senhas no arquivo exportado')).toHaveCount(0);
  expect(await page.content()).not.toContain('so-o-gestor-ve');
  await expect(page.getByRole('button', { name: 'Salvar ficha' })).toBeVisible();
  await semRolagemHorizontal(page);
});
