// Scheduled actions in a real browser (David, 2026-11-14): in the "Implantação" tab of a customer, "Ações agendadas" creates a weekly
// schedule, pauses and resumes it, creates one for chosen machines, shows that nothing ran yet, and deletes. Both projects (celular and
// desktop); no horizontal scroll.
import { expect, test } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

test('agendar, pausar, retomar, escolher máquinas e apagar uma ação agendada', async ({ page }) => {
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Agenda');
  const origin = new URL(page.url()).origin;
  const detalhe = (await (await page.request.get(`/api/clientes/${cliente.id}`)).json()) as {
    unidades: { id: string }[];
  };
  const maquina = await page.request.post('/api/maquinas', {
    data: { clienteId: cliente.id, unidadeId: detalhe.unidades[0]!.id, nome: 'PC-AGENDA-1' },
    headers: { origin },
  });
  expect(maquina.status(), await maquina.text()).toBe(201);

  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Implantação' }).click();
  const secao = page.getByRole('region', { name: 'Ações agendadas' });
  await expect(secao.getByText('Nenhuma ação agendada')).toBeVisible();
  // The customer was born with the remote actions off: the section says so.
  await expect(secao.getByText(/ações remotas estão desligadas para este cliente/)).toBeVisible();

  // A weekly schedule for all the machines.
  await secao.getByRole('button', { name: 'Agendar ação' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Agendar uma ação' });
  await dialogo
    .getByLabel('O que fazer')
    .selectOption({ label: 'Medir a temperatura do processador' });
  await dialogo.getByLabel('Quando repetir').selectOption({ label: 'Toda semana' });
  await dialogo.getByLabel('Dia da semana').selectOption({ label: 'Segunda-feira' });
  await dialogo.getByLabel('Hora').fill('23:30');
  await dialogo.getByRole('button', { name: 'Agendar', exact: true }).click();
  await expect(dialogo).toBeHidden();
  const cartao = secao.getByRole('listitem').first();
  await expect(cartao.getByText('Medir a temperatura do processador')).toBeVisible();
  await expect(cartao.getByText(/Toda segunda-feira, às 23:30/)).toBeVisible();
  await expect(cartao.getByText(/Próxima:/)).toBeVisible();

  // Pause and resume.
  await cartao.getByRole('button', { name: 'Pausar' }).click();
  await expect(cartao.getByText('Pausado')).toBeVisible();
  await expect(cartao.getByText(/Próxima:/)).toHaveCount(0);
  await cartao.getByRole('button', { name: 'Retomar' }).click();
  await expect(cartao.getByText('Pausado')).toHaveCount(0);

  // Nothing ran yet.
  await cartao.getByRole('button', { name: 'Ver resultados' }).click();
  await expect(cartao.getByText('Ainda não rodou nenhuma vez.')).toBeVisible();
  await semRolagemHorizontal(page);

  // A schedule for chosen machines needs at least one machine ticked.
  await secao.getByRole('button', { name: 'Agendar ação' }).click();
  await dialogo.getByLabel('Nome (opcional)').fill('Limpeza do caixa');
  await dialogo.getByLabel('Só as máquinas que eu escolher').check();
  await expect(dialogo.getByRole('button', { name: 'Agendar', exact: true })).toBeDisabled();
  await dialogo.getByLabel(/PC-AGENDA-1/).check();
  await dialogo.getByRole('button', { name: 'Agendar', exact: true }).click();
  await expect(dialogo).toBeHidden();
  const escolhido = secao.getByRole('listitem').filter({ hasText: 'Limpeza do caixa' });
  await expect(escolhido.getByText(/1 máquina escolhida/)).toBeVisible();
  await expect(escolhido.getByText(/Todo dia, às 22:00/)).toBeVisible();

  // Delete both.
  for (const item of [cartao, escolhido]) {
    await item.getByRole('button', { name: 'Apagar' }).click();
    const confirmar = page.getByRole('dialog', { name: 'Apagar este agendamento?' });
    await confirmar.getByRole('button', { name: 'Apagar o agendamento' }).click();
    await expect(confirmar).toBeHidden();
  }
  await expect(secao.getByText('Nenhuma ação agendada')).toBeVisible();
  await semRolagemHorizontal(page);
});
