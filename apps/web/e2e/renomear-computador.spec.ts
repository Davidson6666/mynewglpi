// Renaming a computer in the real browser (2026-10-30): the team picks a strict Windows name,
// chooses the two opt-in options, and sees the agent's result in the history. Both desktop and
// mobile projects run this spec.
import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

async function maquinaOnline(
  page: Page,
  request: APIRequestContext,
  nome: string,
  clienteId: string,
) {
  await page.goto(`/clientes/${clienteId}`);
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
  const resposta = await request.post('/api/agente/implantar', {
    data: { codigo, nome, impressao, versao: '0.17.0' },
  });
  expect(resposta.status()).toBe(201);
  const { token } = (await resposta.json()) as { token: string };
  const headers = { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao };
  expect(
    (await request.post('/api/agente/batimento', { headers, data: { versao: '0.17.0' } })).status(),
  ).toBe(200);
  await page.reload();
  await page.getByRole('button', { name: `Aprovar a máquina ${nome}` }).click();
  await page.getByRole('link', { name: new RegExp(nome) }).click();
  return headers;
}

test('a equipe renomeia uma máquina, pede o reinício e vê o resultado claro', async (
  { page, request },
  info,
) => {
  const nome = `PC-REN-${info.project.name}-${Date.now().toString(36)}`.slice(0, 15);
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Renomear computador');
  const headers = await maquinaOnline(page, request, nome, cliente.id);
  const maquinaId = page.url().split('/maquinas/')[1] ?? '';

  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Implantação' }).click();
  const ligar = page.getByRole('button', { name: 'Ligar as ações remotas' });
  if (await ligar.isVisible()) {
    await ligar.click();
    await page
      .getByRole('dialog', { name: 'Ligar as ações remotas?' })
      .getByRole('button', { name: 'Já avisei o cliente, ligar' })
      .click();
  }

  await page.goto(`/maquinas/${maquinaId}`);
  await page.getByRole('tab', { name: 'Ações' }).click();
  await page.getByRole('button', { name: 'Renomear o computador' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Renomear o computador?' });
  const nomeNovo = 'VENDAS-17';
  await expect(dialogo.getByLabel('Novo nome')).toHaveValue('');
  await expect(dialogo.getByLabel('Reiniciar depois')).not.toBeChecked();
  await expect(dialogo.getByLabel('Atualizar também o nome no sistema')).not.toBeChecked();
  await dialogo.getByLabel('Novo nome').fill('nome ruim');
  await expect(dialogo.getByText(/Use de 1 a 15 letras/)).toBeVisible();
  await expect(dialogo.getByRole('button', { name: 'Confirmar' })).toBeDisabled();
  await dialogo.getByLabel('Novo nome').fill(nomeNovo);
  await dialogo.getByLabel('Reiniciar depois').check();
  await dialogo.getByLabel('Atualizar também o nome no sistema').check();
  await expect(dialogo.getByLabel(/Aviso para quem está usando/)).toHaveValue('300');
  await dialogo.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByRole('region', { name: 'Histórico de ações' })).toContainText(
    'Aguardando o agente',
  );

  const recebida = (await (
    await request.get('/api/agente/acoes?espera=0', { headers })
  ).json()) as {
    acoes: Array<{
      id: string;
      acao: string;
      nomeNovo?: string;
      reiniciarDepois?: boolean;
      prazoSegundos?: number | null;
    }>;
  };
  expect(recebida.acoes).toEqual([
    expect.objectContaining({
      acao: 'renomear_computador',
      nomeNovo,
      reiniciarDepois: true,
      prazoSegundos: 300,
    }),
  ]);
  const acaoId = recebida.acoes[0]?.id ?? '';
  expect(
    (
      await request.post(`/api/agente/acoes/${acaoId}/resultado`, {
        headers,
        data: {
          resultado: 'concluida',
          codigo: 'renomeado_sem_reinicio',
        },
      })
    ).status(),
  ).toBe(200);

  const historico = page.getByRole('region', { name: 'Histórico de ações' });
  await expect(historico.getByText(nomeNovo)).toBeVisible({ timeout: 10_000 });
  await expect(historico.getByText(/não foi possível agendar o reinício/i)).toBeVisible({
    timeout: 10_000,
  });
  await semRolagemHorizontal(page);
  await historico.screenshot({ path: info.outputPath(`renomear-computador-${info.project.name}.png`) });
});
