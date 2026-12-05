// The legacy agent (David, 2026-11-06) in a real browser: a machine with Windows 7 and the legacy agent shows a notice on its record
// (inventory only), has no remote actions, and the list of the customer can be narrowed to the "Windows antigo" machines; "Versões do
// agente" chooses the version of each platform. Both projects (celular and desktop); no horizontal scroll.
import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

function inventario(nome: string, windows7: boolean) {
  return {
    agente: { versao: windows7 ? '1.0.0' : '0.20.2', segundosAtivo: 60 },
    maquina: { nome, fabricante: 'Dell Inc.', modelo: 'OptiPlex 380', numeroSerie: null },
    sistema: windows7
      ? {
          nome: 'Microsoft Windows 7 Professional',
          versao: '6.1',
          build: '7601',
          arquitetura: 'x64',
        }
      : { nome: 'Microsoft Windows 11 Pro', versao: '24H2', build: '26100', arquitetura: 'x64' },
    hardware: {
      processador: { modelo: 'Intel(R) Core(TM) i5-12400', nucleos: 6 },
      memoriaTotalBytes: 17_179_869_184,
      discos: [
        {
          nome: 'C:',
          tipo: 'ssd',
          tamanhoBytes: 512_110_190_592,
          livreBytes: 300_000_000_000,
          numeroSerie: null,
        },
      ],
    },
    rede: { macPrincipal: 'AA:BB:CC:DD:EE:02', ipv4: ['192.168.1.30'] },
    software: [],
    servicos: [],
    anydesk: { id: null },
  };
}

async function implantar(
  page: Page,
  request: APIRequestContext,
  codigo: string,
  nome: string,
  legado: boolean,
) {
  const impressao = randomBytes(32).toString('hex');
  const r = await request.post('/api/agente/implantar', {
    data: {
      codigo,
      nome,
      impressao,
      versao: legado ? '1.0.0' : '0.20.2',
      ...(legado ? { plataforma: 'windows-legado-386' } : {}),
    },
  });
  expect(r.status()).toBe(201);
  const { token } = (await r.json()) as { token: string };
  const enviado = await request.post('/api/agente/inventario', {
    headers: { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao },
    data: {
      chaveEnvio: crypto.randomUUID(),
      coletadoEm: new Date().toISOString(),
      dados: inventario(nome, legado),
    },
  });
  expect(enviado.status()).toBe(200);
}

async function prepararCliente(page: Page, request: APIRequestContext, info: TestInfo) {
  const sufixo = `${info.project.name}-${Date.now().toString(36)}`;
  const antigo = `PC-W7-${sufixo}`;
  const novo = `PC-W11-${sufixo}`;
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Legado');
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Implantação' }).click();
  await page.getByRole('button', { name: 'Gerar código de implantação' }).click();
  await page
    .getByRole('dialog', { name: 'Gerar código de implantação' })
    .getByRole('button', { name: 'Gerar código' })
    .click();
  const dialogo = page.getByRole('dialog', { name: 'Código de implantação', exact: true });
  const codigo = (await dialogo.getByText(/^IMPL(-[A-HJ-KM-NP-Z2-9]{4}){4}$/).textContent()) ?? '';
  await dialogo.getByRole('button', { name: 'Fechar' }).last().click();
  await implantar(page, request, codigo, antigo, true);
  await implantar(page, request, codigo, novo, false);
  await page.reload();
  for (const nome of [antigo, novo]) {
    await page.getByRole('button', { name: `Aprovar a máquina ${nome}` }).click();
    await expect(page.getByRole('button', { name: `Aprovar a máquina ${nome}` })).toHaveCount(0);
  }
  return { cliente, antigo, novo };
}

test('o filtro "Windows antigo" mostra só as máquinas do agente legado, e a ficha avisa que é só inventário', async ({
  page,
  request,
}, info) => {
  const { cliente, antigo, novo } = await prepararCliente(page, request, info);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Máquinas' }).click();
  await expect(page.getByRole('link', { name: new RegExp(antigo) }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(novo) }).first()).toBeVisible();

  await page.getByLabel('Só Windows antigo').check();
  await expect(page.getByRole('link', { name: new RegExp(antigo) }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(novo) })).toHaveCount(0);
  await semRolagemHorizontal(page);

  await page
    .getByRole('link', { name: new RegExp(antigo) })
    .first()
    .click();
  await expect(
    page.getByText(
      'Agente legado: só inventário. Ações remotas e saúde não existem nesta máquina.',
    ),
  ).toBeVisible();
  await page.getByRole('tab', { name: 'Ações' }).click();
  await expect(page.getByText(/agente legado, que só faz inventário/)).toBeVisible();
  await semRolagemHorizontal(page);
});

test('o filtro "Versão do agente" mostra só as máquinas da versão escolhida (David, 2026-11-07)', async ({
  page,
  request,
}, info) => {
  const { cliente, antigo, novo } = await prepararCliente(page, request, info);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Máquinas' }).click();
  // The version shows on the row, and both machines are listed before filtering.
  await expect(
    page.getByRole('link', { name: new RegExp(`${antigo}.*agente 1\\.0\\.0`) }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(novo) }).first()).toBeVisible();

  const seletor = page.getByLabel('Versão do agente');
  await expect(seletor.locator('option')).toHaveText(['Todas', '1.0.0', '0.20.2', 'Sem agente']);
  await seletor.selectOption('0.20.2');
  await expect(page.getByRole('link', { name: new RegExp(novo) }).first()).toBeVisible();
  // The block "Máquinas que mais precisam de atenção" is not narrowed by the filters: look only at the units.
  await expect(page.locator('details').getByRole('link', { name: new RegExp(antigo) })).toHaveCount(
    0,
  );
  await semRolagemHorizontal(page);

  await seletor.selectOption('Sem agente');
  await expect(page.locator('details').getByRole('link', { name: /PC-W/ })).toHaveCount(0);
  await seletor.selectOption('Todas');
  await expect(page.getByRole('link', { name: new RegExp(antigo) }).first()).toBeVisible();
});

test('os filtros "Situação" e "Ordenar por" da lista de máquinas (David, 2026-12-05)', async ({
  page,
  request,
}, info) => {
  const { cliente, antigo, novo } = await prepararCliente(page, request, info);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Máquinas' }).click();
  // The block "Máquinas que mais precisam de atenção" repeats some machines: look only at the units.
  const links = page.locator('details').getByRole('link', { name: /PC-W/ });
  // By name "PC-W11" comes before "PC-W7"; the legacy machine was the first to talk, so "Sem contato há mais tempo" puts it first.
  await expect(links.first()).toContainText(novo);
  await expect(links.first()).toContainText(/cadastrada em \d{2}\/\d{2}\/\d{4}/);
  await page.getByLabel('Ordenar por').selectOption('sem_contato');
  await expect(links.first()).toContainText(antigo);

  // Both machines have an agent and have just talked: online yes, offline and without agent no.
  const situacao = page.getByLabel('Situação');
  await situacao.selectOption('offline');
  await expect(links).toHaveCount(0);
  await situacao.selectOption('sem_agente');
  await expect(links).toHaveCount(0);
  await situacao.selectOption('online');
  await expect(links).toHaveCount(2);
  await semRolagemHorizontal(page);
});

test('a máquina de agente comum não mostra o aviso do agente legado', async ({
  page,
  request,
}, info) => {
  const { novo } = await prepararCliente(page, request, info);
  await page
    .getByRole('link', { name: new RegExp(novo) })
    .first()
    .click();
  await expect(page.getByText('Agente legado: só inventário.')).toHaveCount(0);
});

test('Versões do agente deixa escolher a plataforma, e a legada começa sem versão oferecida', async ({
  page,
}) => {
  await entrarComo(page, 'admin');
  await page.goto('/configuracoes/agente');
  const seletor = page.getByLabel('Plataforma');
  await expect(seletor).toBeVisible();
  await expect(seletor.locator('option')).toHaveCount(3);
  await seletor.selectOption('windows-legado-386');
  await expect(page.getByText('Nenhuma versão está sendo oferecida às máquinas.')).toBeVisible();
  await semRolagemHorizontal(page);
});
