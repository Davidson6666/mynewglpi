// Stage 5, step 9, parts 2 and 3: "who uses this computer". The team writes a name on the machine and links it to the customer's portal
// account; the portal then shows that computer first as "Seu computador", chooses it for the ticket and WARNS (never blocks) when the
// person picks another computer. Both projects (celular and desktop); each project has its own company in the seed.
import { expect, test } from '@playwright/test';
import { dadosPessoas, entrarComEmail, entrarComo, semRolagemHorizontal } from './apoio';

test('a equipe liga o nome à conta e o portal mostra "Seu computador", escolhe ele e avisa ao trocar por outro (sem impedir)', async ({
  page,
}, testInfo) => {
  const d = dadosPessoas(testInfo.project.name);

  // ---- The team: writes the name and links it to the account ----
  await entrarComo(page, 'admin');
  await page.goto(`/maquinas/${d.maquinaMinhaId}`);
  const secao = page.getByRole('region', { name: 'Quem usa este computador' });
  await expect(secao).toContainText('Ninguém informado ainda');
  await secao.getByLabel('Nome completo').fill('Marta Souza');
  await secao.getByLabel('Setor (opcional)').fill('Financeiro');
  await secao.getByRole('button', { name: 'Adicionar' }).click();
  await expect(secao.getByText('Marta Souza', { exact: true })).toBeVisible();
  await expect(secao).toContainText('Financeiro');
  await expect(secao).toContainText('cadastrado pela equipe');
  const conta = secao.getByLabel('Conta de Marta Souza no portal');
  await expect(conta).toHaveValue('');
  await conta.selectOption({ label: `Usuário Teste (${d.clienteEmail})` });
  await expect(conta).not.toHaveValue('');
  // It stays after a reload (it was saved on the server).
  await page.reload();
  await expect(
    page
      .getByRole('region', { name: 'Quem usa este computador' })
      .getByLabel('Conta de Marta Souza no portal'),
  ).not.toHaveValue('');
  await semRolagemHorizontal(page);

  // ---- The customer: sees the own computer first and is warned about another one ----
  await page.context().clearCookies();
  await entrarComEmail(page, d.clienteEmail);
  await page.goto('/minhas-maquinas');
  const seus = page.getByRole('region', { name: 'Seu computador' });
  await expect(
    seus.getByRole('link', { name: new RegExp(`^${d.maquinaMinhaNome}`) }),
  ).toBeVisible();
  await expect(seus.getByText('Seu computador', { exact: true }).last()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Outros computadores da empresa' })).toBeVisible();
  // The other computers do not say who uses them.
  await expect(page.getByText('Marta Souza')).toHaveCount(0);
  await semRolagemHorizontal(page);

  await page.goto('/meus-chamados/novo');
  const maquina = page.getByLabel('Máquina (opcional)');
  // Exactly one is the person's own: it is the one chosen to start with, and no warning appears.
  await expect(maquina).toHaveValue(d.maquinaMinhaId);
  await expect(page.getByText('Você costuma usar')).toHaveCount(0);
  await maquina.selectOption(d.maquinaOutraId);
  const aviso = page.getByRole('status').filter({ hasText: 'Você costuma usar' });
  await expect(aviso).toContainText(d.maquinaMinhaNome);
  await expect(aviso).toContainText(d.maquinaOutraNome);
  await expect(aviso).toContainText('Se for, é só continuar');
  // It only warns: the choice stays and the form is not blocked.
  await expect(maquina).toHaveValue(d.maquinaOutraId);
  await expect(page.getByRole('button', { name: /Enviar chamado/ }).last()).toBeEnabled();
  await semRolagemHorizontal(page);
  // Back to the own computer: the warning goes away.
  await maquina.selectOption(d.maquinaMinhaId);
  await expect(page.getByText('Você costuma usar')).toHaveCount(0);
});
