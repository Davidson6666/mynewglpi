// The visual cleanup of 2026-10-26 in a real browser: the customer page groups the machines by unit and sector with the state of each
// one, the customers list and the panel sum the machines up, the machine record is one page. Both projects (celular and desktop).
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { credenciais, entrarComo, semRolagemHorizontal } from './apoio';

test('a página do cliente agrupa as máquinas por unidade, mostra o estado de cada uma e tem abas', async ({
  page,
  request,
}, info) => {
  const nome = `PC-ORG-${info.project.name}-${Date.now().toString(36)}`;
  await entrarComo(page, 'gestor');
  await page.goto(`/clientes/${credenciais().clienteId}`);

  // A machine that talks (online) and one that waits for approval.
  await page.getByRole('tab', { name: 'Implantação' }).click();
  await page.getByRole('button', { name: 'Gerar código de implantação' }).click();
  await page
    .getByRole('dialog', { name: 'Gerar código de implantação' })
    .getByRole('button', { name: 'Gerar código' })
    .click();
  const dialogo = page.getByRole('dialog', { name: 'Código de implantação', exact: true });
  const codigo = (await dialogo.getByText(/^IMPL(-[A-HJ-KM-NP-Z2-9]{4}){4}$/).textContent()) ?? '';
  await dialogo.getByRole('button', { name: 'Fechar' }).last().click();
  const impressao = randomBytes(32).toString('hex');
  const r = await request.post('/api/agente/implantar', {
    data: { codigo, nome, impressao, versao: '0.9.0' },
  });
  expect(r.status()).toBe(201);
  const { token } = (await r.json()) as { token: string };
  expect(
    (
      await request.post('/api/agente/batimento', {
        headers: { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao },
        data: { versao: '0.9.0' },
      })
    ).status(),
  ).toBe(200);

  await page.reload();
  // The five tabs, with the machines first.
  const abas = page.getByRole('tablist', { name: 'Dados do cliente' });
  for (const aba of ['Máquinas', 'Unidades e setores', 'Implantação', 'Contratos', 'Pessoas']) {
    await expect(abas.getByRole('tab', { name: aba })).toBeVisible();
  }
  await expect(abas.getByRole('tab', { name: 'Máquinas' })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  // The waiting machine is in its own block, not repeated in the table.
  const pendentes = page.getByRole('region', { name: /Máquinas aguardando aprovação/ });
  await expect(pendentes.getByRole('link', { name: nome })).toBeVisible();
  const unidade = page
    .locator('details')
    .filter({ hasText: 'Hospital Exemplo (fictício) - Matriz' })
    .first();
  await expect(unidade.getByRole('link', { name: nome })).toHaveCount(0);
  // The unit says how many machines it has and how many are online; the setor shows its own heading.
  await expect(unidade.locator('summary')).toContainText(/\d+ máquinas? · \d+ online/);
  await expect(unidade.getByRole('heading', { name: /Recepção/ })).toBeVisible();
  await expect(unidade.getByText('Sem agente').first()).toBeVisible();
  await semRolagemHorizontal(page);

  // Approved, it moves to the table with the Online state.
  await pendentes.getByRole('button', { name: `Aprovar a máquina ${nome}` }).click();
  const linha = page.getByRole('link', { name: new RegExp(nome) });
  await expect(linha).toBeVisible();
  await expect(linha).toContainText('Online');
  await semRolagemHorizontal(page);

  // A unit opens and closes by itself (plain HTML): the unit that holds the machine, whichever the code chose.
  // A CSS locator, because a closed unit hides the link from the role-based ones.
  const daMaquina = page.locator('details', { has: page.locator('a', { hasText: nome }) });
  await daMaquina.locator('summary').click();
  await expect(linha).toBeHidden();
  await daMaquina.locator('summary').click();
  await expect(linha).toBeVisible();
});

test('a lista de clientes e o painel somam as máquinas, e a ficha é uma página só', async ({
  page,
}) => {
  await entrarComo(page, 'gestor');
  await page.goto('/clientes');
  await expect(
    page.getByRole('link', { name: /Hospital Exemplo.*\d+ máquinas? · \d+ online/ }),
  ).toBeVisible();
  await semRolagemHorizontal(page);

  await page.goto('/painel');
  const maquinas = page.getByRole('region', { name: 'Máquinas' });
  for (const rotulo of [
    'Total ativas',
    'Online',
    'Offline',
    'Sem agente',
    'Aguardando aprovação',
  ]) {
    await expect(maquinas.getByText(rotulo, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole('region', { name: 'Sem contato há mais tempo' })).toBeVisible();
  await semRolagemHorizontal(page);

  await page.goto(`/maquinas/${credenciais().maquinaId}`);
  const abas = page.getByRole('tablist', { name: 'Ficha da máquina' });
  await expect(abas.getByRole('tab', { name: 'Visão geral' })).toBeVisible();
  await expect(abas.getByRole('tab', { name: 'Resumo' })).toHaveCount(0);
  await expect(abas.getByRole('tab', { name: 'Dados técnicos' })).toHaveCount(0);
  for (const grupo of ['Identificação', 'Situação e rede', 'Cadastro e acesso']) {
    await expect(page.getByRole('region', { name: grupo })).toBeVisible();
  }
  await semRolagemHorizontal(page);
});
