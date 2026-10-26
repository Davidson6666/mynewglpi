// Stage 5, step 7 in a real browser: deployment by customer code. The team generates the secret code on the customer page (shown
// once), a FAKE installer (plain HTTP, like the Go agent) deploys a machine with it, the machine appears WAITING on the customer page
// the customers list and the panel, and the team approves or refuses it. Both projects (celular and desktop); every run uses new names, so
// it can run again.
import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { criarClienteDeTeste, credenciais, entrarComo, semRolagemHorizontal } from './apoio';

async function gerarCodigo(page: Page): Promise<string> {
  await page.getByRole('tab', { name: 'Implantação' }).click();
  await page.getByRole('button', { name: 'Gerar código de implantação' }).click();
  const formulario = page.getByRole('dialog', { name: 'Gerar código de implantação' });
  await expect(formulario.getByLabel('Validade (dias)')).toHaveValue('7');
  await expect(formulario.getByLabel('Quantas máquinas podem usar')).toHaveValue('20');
  await formulario.getByRole('button', { name: 'Gerar código' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Código de implantação', exact: true });
  const codigo = dialogo.getByText(/^IMPL(-[A-HJ-KM-NP-Z2-9]{4}){4}$/);
  await expect(codigo).toBeVisible();
  await expect(dialogo.getByText('O código aparece só agora.')).toBeVisible();
  await semRolagemHorizontal(page);
  const texto = (await codigo.textContent()) ?? '';
  await dialogo.getByRole('button', { name: 'Fechar' }).last().click();
  await expect(dialogo).toHaveCount(0);
  return texto;
}

/** The installer: sends the code, the name of the computer and a fingerprint it has never used. */
async function instalador(request: APIRequestContext, codigo: string, nome: string) {
  const r = await request.post('/api/agente/implantar', {
    data: { codigo, nome, impressao: randomBytes(32).toString('hex'), versao: '0.8.0' },
  });
  expect(r.status()).toBe(201);
  expect((await r.json()) as { pendente: boolean }).toMatchObject({ pendente: true });
}

test('a equipe gera o código, o instalador cadastra a máquina e a equipe aprova', async ({
  page,
  request,
}, info) => {
  const nome = `PC-IMPL-${info.project.name}-${Date.now().toString(36)}`;
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Implantação');
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Implantação' }).click();
  await expect(page.getByRole('heading', { name: 'Implantação pelo instalador' })).toBeVisible();
  await semRolagemHorizontal(page);

  const codigo = await gerarCodigo(page);
  await expect(page.getByText(/0 de 20 máquinas/).first()).toBeVisible();

  await instalador(request, codigo, nome);

  // The machine waits on the customer page, and it is marked in the list of machines.
  await page.reload();
  const pendentes = page.getByRole('region', { name: /Máquinas aguardando aprovação/ });
  await expect(pendentes.getByText(nome)).toBeVisible();
  await semRolagemHorizontal(page);
  await page.getByRole('tab', { name: 'Implantação' }).click();
  await expect(page.getByText(/1 de 20 máquinas/).first()).toBeVisible();

  // And on the list of customers.
  await page.goto('/clientes');
  await expect(
    page
      .getByRole('link')
      .filter({ hasText: cliente.nome })
      .filter({ hasText: 'aguardando aprovação' }),
  ).toBeVisible();
  await semRolagemHorizontal(page);

  // And on the panel, with the buttons.
  await page.goto('/painel');
  await expect(
    page.getByRole('region', { name: /Máquinas aguardando aprovação/ }).getByText(nome),
  ).toBeVisible();
  await semRolagemHorizontal(page);

  // The machine record says so too, and approving there is possible.
  await page.goto(`/clientes/${cliente.id}`);
  await page
    .getByRole('region', { name: /Máquinas aguardando aprovação/ })
    .getByRole('link', { name: nome })
    .click();
  await expect(
    page.getByText('Esta máquina se cadastrou sozinha pelo instalador e aguarda a sua aprovação.'),
  ).toBeVisible();
  await semRolagemHorizontal(page);
  await page.getByRole('button', { name: `Aprovar a máquina ${nome}` }).click();
  await expect(page.getByText('Esta máquina se cadastrou sozinha pelo instalador')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: nome, level: 1 })).toBeVisible();

  // Approved: nothing waits for it any more, on the customer page.
  await page.goto(`/clientes/${cliente.id}`);
  await expect(page.getByRole('link', { name: new RegExp(nome) })).toBeVisible();
  await expect(
    page.getByRole('link', { name: new RegExp(`${nome}.*Aguardando aprovação`) }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('region', { name: /Máquinas aguardando aprovação/ }).getByText(nome),
  ).toHaveCount(0);
});

test('recusar pede confirmação, desativa a máquina e tira ela da fila de aprovação', async ({
  page,
  request,
}, info) => {
  const nome = `PC-RECUSA-${info.project.name}-${Date.now().toString(36)}`;
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Recusa');
  await page.goto(`/clientes/${cliente.id}`);
  const codigo = await gerarCodigo(page);
  await instalador(request, codigo, nome);

  await page.reload();
  const pendentes = page.getByRole('region', { name: /Máquinas aguardando aprovação/ });
  await expect(pendentes.getByText(nome)).toBeVisible();
  await page.getByRole('button', { name: `Recusar a máquina ${nome}` }).click();
  const dialogo = page.getByRole('dialog', { name: 'Recusar esta máquina?' });
  await expect(dialogo.getByText('O cliente nunca chega a ver essa máquina.')).toBeVisible();
  await semRolagemHorizontal(page);
  await dialogo.getByRole('button', { name: 'Recusar máquina' }).click();
  await expect(pendentes.getByText(nome)).toHaveCount(0);

  // Nothing was deleted: it shows among the deactivated machines, still not approved.
  await page.getByLabel('Mostrar desativadas').check();
  await expect(page.getByRole('link', { name: new RegExp(`${nome}.*desativada`) })).toBeVisible();
});

test('o código pode ser revogado e o instalador deixa de aceitá-lo', async ({
  page,
  request,
}, info) => {
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Revogação');
  await page.goto(`/clientes/${cliente.id}`);
  const codigo = await gerarCodigo(page);

  await page
    .getByRole('button', { name: /^Revogar o código da unidade/ })
    .first()
    .click();
  const dialogo = page.getByRole('dialog', { name: 'Revogar este código?' });
  await semRolagemHorizontal(page);
  await dialogo.getByRole('button', { name: 'Revogar código' }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(page.getByText('Revogado').first()).toBeVisible();

  const r = await request.post('/api/agente/implantar', {
    data: {
      codigo,
      nome: `PC-REVOGADO-${info.project.name}`,
      impressao: randomBytes(32).toString('hex'),
      versao: '0.8.0',
    },
  });
  expect(r.status()).toBe(400);
});

test('quem não pode cadastrar máquinas não vê código nem fila de aprovação', async ({ page }) => {
  await entrarComo(page, 'tecnico');
  await page.goto('/clientes');
  await expect(page.getByRole('heading', { name: 'Clientes', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: /Máquinas aguardando aprovação/ })).toHaveCount(0);
  await page.goto(`/clientes/${credenciais().clienteId}`);
  await expect(page.getByRole('button', { name: 'Gerar código de implantação' })).toHaveCount(0);
});
