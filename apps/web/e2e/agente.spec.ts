// Stage 5, step 1 in a real browser: the agent tab on the machine record, with a FAKE agent (plain
// HTTP calls, like the Go agent will make). The team generates the code (shown once), the agent
// enrolls and reports, the record shows Online and the origin of each value, the customer sees only
// Online/Offline, and revoking works from the screen. Both projects (celular and desktop).
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { dadosAgente, entrarComEmail, entrarComo, semRolagemHorizontal } from './apoio';

const IMPRESSAO = 'a'.repeat(64);

function inventario(extra: { memoria?: number } = {}) {
  return {
    agente: { versao: '0.1.0', segundosAtivo: 60 },
    maquina: {
      nome: 'PC-DO-TESTE',
      fabricante: 'Dell Inc.',
      modelo: 'OptiPlex 7090',
      numeroSerie: 'SN-AGENTE-E2E',
    },
    sistema: {
      nome: 'Windows 11 Pro',
      versao: '23H2',
      build: '22631.4317',
      arquitetura: 'x64',
      ultimaAtualizacaoEm: '2026-10-10',
    },
    hardware: {
      processador: { modelo: 'Intel Core i5-11500', nucleos: 6 },
      memoriaTotalBytes: extra.memoria ?? 17_179_869_184,
      discos: [
        {
          nome: 'C:',
          tipo: 'ssd',
          tamanhoBytes: 512_110_190_592,
          livreBytes: 200_000_000_000,
          numeroSerie: 'DISCO-E2E-001',
        },
      ],
    },
    rede: { macPrincipal: 'AA:BB:CC:DD:EE:77', ipv4: ['192.168.50.25'] },
    software: [
      { nome: 'Google Chrome', versao: '130.0.0.0', editor: 'Google LLC' },
      {
        nome: 'Programa com um nome bem comprido para testar a quebra de linha no celular sem rolagem',
        versao: '1.2.3',
        editor: 'Editora Exemplo Ltda',
      },
    ],
    servicos: [
      { nome: 'Spooler', estado: 'rodando' },
      { nome: 'wuauserv', estado: 'parado' },
    ],
    usuario: { contaAtual: 'maria.financeiro' },
    anydesk: { id: '555666777' },
  };
}

/** The fake agent: enrolls with the code and sends one heartbeat and one inventory. */
async function agenteFalso(request: APIRequestContext, codigo: string) {
  const r = await request.post('/api/agente/registrar', {
    data: { codigo, impressao: IMPRESSAO, versao: '0.1.0' },
  });
  expect(r.status()).toBe(201);
  const { token } = (await r.json()) as { token: string };
  const headers = { authorization: `Bearer ${token}`, 'x-agente-impressao': IMPRESSAO };
  const enviar = (dados: ReturnType<typeof inventario>) =>
    request.post('/api/agente/inventario', {
      headers,
      data: {
        chaveEnvio: crypto.randomUUID(),
        coletadoEm: new Date().toISOString(),
        dados,
      },
    });
  return {
    token,
    headers,
    batimento: () => request.post('/api/agente/batimento', { headers, data: { versao: '0.1.0' } }),
    inventario: enviar,
  };
}

/** The value (dd) that follows a label (dt) whose text is exactly this one. */
function valorDe(page: Page, rotulo: string) {
  return page
    .locator('dt')
    .filter({ hasText: new RegExp(`^${rotulo}$`) })
    .locator('xpath=following-sibling::dd[1]');
}

async function abrirAbaAgente(page: Page, maquinaId: string): Promise<void> {
  await page.goto(`/maquinas/${maquinaId}`);
  await page.getByRole('tab', { name: 'Agente' }).click();
  await expect(page.getByRole('button', { name: 'Gerar código de instalação' })).toBeVisible();
}

async function gerarCodigoNaTela(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Gerar código de instalação' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Código de instalação' });
  await expect(dialogo).toBeVisible();
  const texto = await dialogo.locator('span.font-mono').first().innerText();
  expect(texto).toMatch(/^[A-HJ-KM-NP-Z2-9]{4}(-[A-HJ-KM-NP-Z2-9]{4}){3}$/);
  await expect(dialogo.getByText('O código aparece só agora')).toBeVisible();
  await semRolagemHorizontal(page);
  await dialogo.getByRole('button', { name: 'Fechar', exact: true }).last().click();
  await expect(dialogo).toBeHidden();
  return texto;
}

test('the team generates the code, the agent reports, and the record shows state, origin and inventory', async ({
  page,
  request,
}, testInfo) => {
  const dados = dadosAgente(testInfo.project.name);
  await entrarComo(page, 'gestor');
  await page.goto(`/maquinas/${dados.maquinaId}`);
  await expect(page.getByRole('heading', { level: 1, name: dados.maquinaNome })).toBeVisible();
  await expect(valorDe(page, 'Agente')).toHaveText('Sem agente');
  await semRolagemHorizontal(page);

  await page.getByRole('tab', { name: 'Agente' }).click();
  const codigo = await gerarCodigoNaTela(page);
  // The code is not on the page any more; only the fact that one is open.
  await expect(page.getByText('Há um código de instalação aberto')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(codigo);
  await expect(page.locator('body')).not.toContainText(codigo.replaceAll('-', ''));
  await semRolagemHorizontal(page);

  const agente = await agenteFalso(request, codigo.replaceAll('-', '').toLowerCase());
  expect((await agente.inventario(inventario())).status()).toBe(200);

  // The record now: online, with the version, and the values the agent gave.
  await page.reload();
  await expect(valorDe(page, 'Agente')).toHaveText('Online');
  await page.getByRole('tab', { name: 'Agente' }).click();
  await expect(valorDe(page, 'Situação')).toHaveText('Online');
  await expect(valorDe(page, 'Versão do agente').first()).toHaveText('0.1.0');
  await expect(page.getByText('Há um código de instalação aberto')).toHaveCount(0);
  await semRolagemHorizontal(page);

  // The inventory is read only when asked (the read is audited).
  await expect(page.getByText('Google Chrome')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ver inventário' }).click();
  await expect(page.getByText('Google Chrome')).toBeVisible();
  await expect(page.getByText('AA:BB:CC:DD:EE:77')).toBeVisible();
  await expect(page.getByText('OptiPlex 7090')).toBeVisible();
  await expect(page.getByText('Spooler')).toBeVisible();
  // The AnyDesk ID is never printed here: it is revealed (and audited) in Dados técnicos.
  await expect(page.locator('body')).not.toContainText('555666777');
  await semRolagemHorizontal(page);
  await page.getByLabel('Filtrar programas e serviços').fill('chrome');
  await expect(page.getByText('Programas instalados (1 de 2)')).toBeVisible();
  await expect(page.getByText('Serviços (0 de 2)')).toBeVisible();

  // Origin of each value: the agent's wins over what was typed.
  await page.getByRole('tab', { name: 'Dados técnicos' }).click();
  await expect(valorDe(page, 'IP interno')).toContainText('192.168.50.25');
  await expect(valorDe(page, 'IP interno')).toContainText('Coletado pelo agente');
  await expect(valorDe(page, 'Serial')).toContainText('SN-AGENTE-E2E');
  await expect(valorDe(page, 'Serial')).toContainText('Coletado pelo agente');
  await page.getByRole('tab', { name: 'Resumo' }).click();
  await expect(valorDe(page, 'Usuário atual').last()).toContainText('maria.financeiro');
  await expect(valorDe(page, 'Usuário atual').last()).toContainText('Coletado pelo agente');
  await semRolagemHorizontal(page);

  // The history tells what happened, with "Sistema" as the author of the agent's changes.
  await page.getByRole('tab', { name: 'Histórico' }).click();
  await expect(page.getByText('Agente instalado')).toBeVisible();
  await expect(page.getByText('Versão 0.1.0.')).toBeVisible();
  await expect(page.getByText('usuario-digitado-a-mao')).toBeVisible();
  await semRolagemHorizontal(page);

  // A change in the hardware is written in the history.
  expect((await agente.inventario(inventario({ memoria: 34_359_738_368 }))).status()).toBe(200);
  await page.reload();
  await page.getByRole('tab', { name: 'Histórico' }).click();
  await expect(page.getByText('Mudou: memória.')).toBeVisible();
});

test('the customer sees only Online or Offline on its machine, and nothing of the inventory', async ({
  page,
  request,
  browser,
}, testInfo) => {
  const dados = dadosAgente(testInfo.project.name);
  await entrarComo(page, 'gestor');
  await abrirAbaAgente(page, dados.maquinaId);
  const codigo = await gerarCodigoNaTela(page);
  const agente = await agenteFalso(request, codigo);
  expect((await agente.inventario(inventario())).status()).toBe(200);

  const contexto = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: page.viewportSize() ?? undefined,
  });
  const paginaCliente = await contexto.newPage();
  try {
    await entrarComEmail(paginaCliente, dados.clienteEmail);
    await paginaCliente.goto('/minhas-maquinas');
    await expect(paginaCliente.getByText(dados.maquinaNome, { exact: true })).toBeVisible();
    await expect(paginaCliente.getByText('Online', { exact: true })).toBeVisible();
    await expect(paginaCliente.locator('body')).not.toContainText('Google Chrome');
    await expect(paginaCliente.locator('body')).not.toContainText('AA:BB:CC');
    await expect(paginaCliente.locator('body')).not.toContainText('0.1.0');
    await semRolagemHorizontal(paginaCliente);

    // The team routes about the agent do not exist for a customer.
    const r = await paginaCliente.evaluate(async (id) => {
      const x = await fetch(`/api/maquinas/${id}/agente`);
      return x.status;
    }, dados.maquinaId);
    expect(r).toBe(404);
  } finally {
    await contexto.close();
  }
});

test('revoking from the screen stops the agent at once, and a copied token is shown as a clone', async ({
  page,
  request,
}, testInfo) => {
  const dados = dadosAgente(testInfo.project.name);
  await entrarComo(page, 'gestor');
  await abrirAbaAgente(page, dados.maquinaId);
  const codigo = await gerarCodigoNaTela(page);
  const agente = await agenteFalso(request, codigo);
  expect((await agente.batimento()).status()).toBe(200);

  await page.reload();
  await page.getByRole('tab', { name: 'Agente' }).click();
  await page.getByRole('button', { name: 'Revogar agente' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Revogar agente?' });
  await expect(dialogo).toBeVisible();
  await semRolagemHorizontal(page);
  await dialogo.getByRole('button', { name: 'Revogar agente' }).click();
  await expect(dialogo).toBeHidden();
  await expect(valorDe(page, 'Situação')).toHaveText('Sem agente');
  expect((await agente.batimento()).status()).toBe(401);

  // New code, new enrollment; then the same token comes from a machine with another fingerprint.
  const segundo = await gerarCodigoNaTela(page);
  const novo = await agenteFalso(request, segundo);
  expect((await novo.batimento()).status()).toBe(200);
  const clone = await request.post('/api/agente/batimento', {
    headers: { authorization: `Bearer ${novo.token}`, 'x-agente-impressao': 'b'.repeat(64) },
    data: { versao: '0.1.0' },
  });
  expect(clone.status()).toBe(401);
  expect((await novo.batimento()).status()).toBe(401);

  await page.reload();
  await page.getByRole('tab', { name: 'Histórico' }).click();
  await expect(page.getByText('Revogado pela equipe.')).toBeVisible();
  await expect(page.getByText('provável cópia do disco')).toBeVisible();
  await semRolagemHorizontal(page);
});
