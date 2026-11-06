// Stage 5, step 8 in a real browser: remote actions. The customer switch is off at first; the team turns it on (after the warning),
// asks for an action on an online machine, confirms, sees it wait for the agent, and sees the result when a FAKE agent (plain
// HTTP, like the Go one) picks it up and reports. Both projects (celular and desktop).
import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { criarClienteDeTeste, credenciais, entrarComo, semRolagemHorizontal } from './apoio';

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
  const r = await request.post('/api/agente/implantar', {
    data: { codigo, nome, impressao, versao: '0.9.0' },
  });
  expect(r.status()).toBe(201);
  const { token } = (await r.json()) as { token: string };
  const headers = { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao };
  expect(
    (await request.post('/api/agente/batimento', { headers, data: { versao: '0.9.0' } })).status(),
  ).toBe(200);
  await page.reload();
  await page.getByRole('button', { name: `Aprovar a máquina ${nome}` }).click();
  await page.getByRole('link', { name: new RegExp(nome) }).click();
  return headers;
}

test('o recurso nasce desligado, a equipe liga, pede uma ação e vê o resultado que o agente relata', async ({
  page,
  request,
}, info) => {
  const nome = `PC-ACAO-${info.project.name}-${Date.now().toString(36)}`;
  await entrarComo(page, 'gestor');
  // A customer made for this test is born with the switch OFF, as every customer is.
  const cliente = await criarClienteDeTeste(page, 'Ações');
  const headers = await maquinaOnline(page, request, nome, cliente.id);
  const idDaMaquina = page.url().split('/maquinas/')[1] ?? '';

  // Off at first: the buttons exist (the gestor has the permission) but the server refuses with a clear sentence.
  await page.getByRole('tab', { name: 'Ações' }).click();
  await semRolagemHorizontal(page);
  await page.getByRole('button', { name: 'Limpar o cache de DNS' }).click();
  const confirmar = page.getByRole('dialog', { name: 'Limpar o cache de DNS?' });
  await expect(confirmar.getByText('Esvazia a memória de endereços do Windows')).toBeVisible();
  await confirmar.getByRole('button', { name: 'Confirmar' }).click();
  await expect(confirmar.getByText(/desligadas para este cliente/)).toBeVisible();
  await confirmar.getByRole('button', { name: 'Cancelar' }).click();

  // The team turns it on, after the warning about telling the customer.
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Implantação' }).click();
  const ligar = page.getByRole('button', { name: 'Ligar as ações remotas' });
  if (await ligar.isVisible()) {
    await ligar.click();
    const aviso = page.getByRole('dialog', { name: 'Ligar as ações remotas?' });
    await expect(aviso.getByText(/Combine com o cliente antes/)).toBeVisible();
    await semRolagemHorizontal(page);
    await aviso.getByRole('button', { name: 'Já avisei o cliente, ligar' }).click();
  }
  await expect(page.getByRole('button', { name: 'Desligar as ações remotas' })).toBeVisible();

  // The action, with its confirmation.
  await page.goto(`/maquinas/${idDaMaquina}`);
  await page.getByRole('tab', { name: 'Ações' }).click();
  await page.getByRole('button', { name: 'Limpar arquivos temporários' }).click();
  const c2 = page.getByRole('dialog', { name: 'Limpar arquivos temporários?' });
  await expect(
    c2.getByText(/Não mexe em documentos, downloads nem na área de trabalho/),
  ).toBeVisible();
  await c2.getByRole('button', { name: 'Confirmar' }).click();
  const historico = page.getByRole('region', { name: 'Histórico de ações' });
  await expect(historico.getByText('Aguardando o agente')).toBeVisible();
  await semRolagemHorizontal(page);

  // The fake agent picks it up (once) and reports the result with the numbers.
  const recebida = (await (
    await request.get('/api/agente/acoes?espera=0', { headers })
  ).json()) as {
    ativas: boolean;
    acoes: { id: string; acao: string }[];
  };
  expect(recebida.acoes).toHaveLength(1);
  expect(recebida.acoes[0]?.acao).toBe('limpar_temporarios');
  const segunda = (await (await request.get('/api/agente/acoes?espera=0', { headers })).json()) as {
    acoes: unknown[];
  };
  expect(segunda.acoes).toHaveLength(0);
  await expect(historico.getByText('Em execução')).toBeVisible({ timeout: 10_000 });
  const relato = await request.post(`/api/agente/acoes/${recebida.acoes[0]?.id}/resultado`, {
    headers,
    data: { resultado: 'concluida', codigo: 'ok', numeros: { arquivos: 12, bytes: 3_145_728 } },
  });
  expect(relato.status()).toBe(200);
  await expect(historico.getByText('Concluída')).toBeVisible({ timeout: 10_000 });
  await expect(historico.getByText(/12 arquivos removidos \(3 MB\)/)).toBeVisible();
  await semRolagemHorizontal(page);

  // A restart warns the person: the dialog says so and has the time.
  await page.getByRole('button', { name: 'Reiniciar o computador' }).click();
  const c3 = page.getByRole('dialog', { name: 'Reiniciar o computador?' });
  await expect(c3.getByText(/vê um aviso na tela com a contagem/)).toBeVisible();
  await expect(c3.getByLabel(/Aviso para quem está usando/)).toHaveValue('300');
  await semRolagemHorizontal(page);

  // "Agora, sem aviso": no countdown. The dialog says what that means, the agent gets the explicit flag and the history says so.
  await c3.getByLabel(/Aviso para quem está usando/).selectOption({ label: 'Agora, sem aviso' });
  await expect(c3.getByText(/reinicia na hora, sem aviso nenhum/)).toBeVisible();
  await expect(c3.getByText(/vê um aviso na tela com a contagem/)).toHaveCount(0);
  await semRolagemHorizontal(page);
  await c3.getByRole('button', { name: 'Confirmar' }).click();
  await expect(historico.getByText('Aguardando o agente')).toBeVisible();
  const agora = (await (await request.get('/api/agente/acoes?espera=0', { headers })).json()) as {
    acoes: { id: string; acao: string; prazoSegundos: number | null; agora?: boolean }[];
  };
  expect(agora.acoes).toHaveLength(1);
  expect(agora.acoes[0]).toMatchObject({ acao: 'reiniciar', prazoSegundos: 0, agora: true });
  const relatoAgora = await request.post(`/api/agente/acoes/${agora.acoes[0]?.id}/resultado`, {
    headers,
    data: { resultado: 'concluida', codigo: 'reiniciando', numeros: { prazoSegundos: 0 } },
  });
  expect(relatoAgora.status()).toBe(200);
  await expect(historico.getByText(/reinício imediato, sem aviso/)).toBeVisible({
    timeout: 10_000,
  });
  await semRolagemHorizontal(page);
});

test('técnico sem a permissão vê o histórico mas não os botões', async ({ page }) => {
  await entrarComo(page, 'tecnico');
  await page.goto(`/maquinas/${credenciais().maquinaId}`);
  await page.getByRole('tab', { name: 'Ações' }).click();
  await expect(page.getByText('não tem a permissão para pedir ações')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reiniciar o computador' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Histórico de ações' })).toBeVisible();
});
