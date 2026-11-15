// Diagnosis in a real browser (David, 2026-11-15): an agent reports a problem, the team sees it on the machine and on the "Problemas" page with the
// step-by-step fix, and a code shown by the installer opens its recipe. Both projects (celular and desktop); no horizontal scroll.
import { expect, test } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

test('o problema reportado pelo agente aparece com o passo a passo, e o código do instalador abre a receita', async ({
  page,
}, info) => {
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Diagnostico');
  const origin = new URL(page.url()).origin;
  const detalhe = (await (await page.request.get(`/api/clientes/${cliente.id}`)).json()) as {
    unidades: { id: string }[];
  };
  const nome = `PC-DIAG-${info.project.name}`;
  const m = await page.request.post('/api/maquinas', {
    data: { clienteId: cliente.id, unidadeId: detalhe.unidades[0]!.id, nome },
    headers: { origin },
  });
  expect(m.status(), await m.text()).toBe(201);
  const maquinaId = ((await m.json()) as { id: string }).id;

  // The agent enrolls and reports one problem.
  const gerado = await page.request.post(`/api/maquinas/${maquinaId}/agente/codigo`, {
    data: {},
    headers: { origin },
  });
  expect(gerado.status(), await gerado.text()).toBe(201);
  const { codigo } = (await gerado.json()) as { codigo: string };
  const impressao = (info.project.name === 'celular' ? 'c' : 'd').repeat(64);
  const reg = await page.request.post('/api/agente/registrar', {
    data: { codigo, impressao, versao: '0.23.0' },
  });
  expect(reg.status(), await reg.text()).toBe(201);
  const { token } = (await reg.json()) as { token: string };
  const env = await page.request.post('/api/agente/eventos', {
    headers: { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao },
    data: {
      eventos: [{ codigo: 'COLETA_WMI_INDISPONIVEL', ocorridoEm: new Date().toISOString() }],
    },
  });
  expect(env.status(), await env.text()).toBe(200);

  // On the machine: the Agent tab, on request (the reading is audited).
  await page.goto(`/maquinas/${maquinaId}`);
  await page.getByRole('tab', { name: 'Agente' }).click();
  await page.getByRole('button', { name: 'Ver problemas do agente' }).click();
  const secao = page.getByRole('region', { name: 'Diagnóstico' });
  await expect(
    secao.getByText('O Windows não responde ao serviço de gerenciamento (WMI)'),
  ).toBeVisible();
  await secao.getByRole('button', { name: 'Ver o passo a passo' }).click();
  await expect(secao.getByText(/winmgmt \/verifyrepository/)).toBeVisible();
  await semRolagemHorizontal(page);

  // The page "Problemas": the event of the portfolio and the code box.
  await page.goto('/problemas');
  await expect(page.getByRole('heading', { name: 'Problemas' })).toBeVisible();
  await expect(page.getByText(nome)).toBeVisible();
  await page.getByLabel('Código mostrado pelo instalador').fill('Gravar_Endereco-5');
  await page.getByRole('button', { name: 'Ver o passo a passo' }).first().click();
  await expect(page.getByText('Não consegui gravar o endereço do servidor')).toBeVisible();
  await expect(page.getByText(/acesso negado/i)).toBeVisible();
  await semRolagemHorizontal(page);

  // A code that is not the installer's gets a plain sentence.
  await page.getByLabel('Código mostrado pelo instalador').fill('isso nao existe');
  await page.getByRole('button', { name: 'Ver o passo a passo' }).first().click();
  await expect(page.getByText(/não é de uma instalação/)).toBeVisible();
});
