// The technical data of a machine in a real browser (2026-10-26): processor and memory with its modules, video adapters, disks,
// board and BIOS, system and antivirus, all in "Dados técnicos". Extended on 2026-10-30 (agent 0.15.0): equipment type, monitors,
// connection and installed browsers. The machine is made the new way (deployment code, a fake installer, approval), so the test
// needs no machine prepared by the seed. Both projects (celular and desktop).
import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

function inventario(nome: string) {
  return {
    agente: { versao: '0.9.0', segundosAtivo: 60 },
    maquina: { nome, fabricante: 'Dell Inc.', modelo: 'OptiPlex 7090', numeroSerie: null },
    sistema: {
      nome: 'Windows 11 Pro',
      versao: '23H2',
      build: '22631.4317',
      arquitetura: 'x64',
      instaladoEm: '2024-03-05',
      antivirus: { estado: 'protegido', produtos: ['Microsoft Defender'] },
    },
    hardware: {
      processador: { modelo: 'Intel Core i5-11500', nucleos: 6 },
      threads: 12,
      frequenciaMhz: 2712,
      memoriaTotalBytes: 17_179_869_184,
      memoriaModulos: [
        {
          capacidadeBytes: 8_589_934_592,
          tipo: 'DDR4',
          velocidadeMhz: 3200,
          fabricante: 'Samsung',
          partNumber: 'M471A1K43',
        },
        {
          capacidadeBytes: 8_589_934_592,
          tipo: 'DDR4',
          velocidadeMhz: 3200,
          fabricante: 'Samsung',
          partNumber: 'M471A1K43',
        },
      ],
      gpus: [
        { modelo: 'Intel(R) UHD Graphics 750', memoriaBytes: null, driver: '30.0.101.1340' },
        {
          modelo:
            'NVIDIA GeForce RTX 3050 com um nome bem comprido para testar a quebra de linha no celular',
          memoriaBytes: 6_442_450_944,
          driver: '32.0.16.2101',
        },
      ],
      placaMae: { fabricante: 'Dell Inc.', modelo: '0K3CM7' },
      bios: { fabricante: 'Dell Inc.', versao: '1.12.0', data: '07/20/2021' },
      discos: [
        {
          nome: 'C:',
          tipo: 'ssd',
          tamanhoBytes: 512_110_190_592,
          livreBytes: 200_000_000_000,
          numeroSerie: null,
        },
      ],
    },
    rede: { macPrincipal: 'AA:BB:CC:DD:EE:99', ipv4: ['192.168.77.25'] },
    // A program that is not a browser: the tab must never list programs.
    software: [{ nome: 'Programa Interno XYZ', versao: '1.0', editor: null }],
    servicos: [{ nome: 'Spooler', estado: 'rodando' }],
    anydesk: { id: null },
  };
}

/** What an agent 0.15.0 adds: equipment type, two monitors, the connection and two browsers installed. */
function inventarioAmpliado(nome: string) {
  const base = inventario(nome);
  return {
    ...base,
    agente: { ...base.agente, versao: '0.15.0' },
    maquina: { ...base.maquina, tipoEquipamento: 'notebook' },
    hardware: {
      ...base.hardware,
      monitores: [
        {
          fabricante: 'AUO',
          modelo: null,
          polegadas: 15.5,
          larguraPx: 1920,
          alturaPx: 1080,
          hz: 144,
          principal: true,
        },
        {
          fabricante: 'SAM',
          modelo: 'S24F350',
          polegadas: null,
          larguraPx: 1366,
          alturaPx: 768,
          hz: null,
          principal: false,
        },
      ],
    },
    rede: { ...base.rede, conexao: 'wifi' },
    software: [
      { nome: 'Google Chrome', versao: '130.0', editor: 'Google LLC' },
      { nome: 'Microsoft Edge', versao: '130.0', editor: null },
      { nome: 'Programa Interno XYZ', versao: '1.0', editor: null },
    ],
  };
}

/** What an agent 0.19.0 adds: the machine health. */
function inventarioComSaude(nome: string) {
  const base = inventarioAmpliado(nome);
  return {
    ...base,
    agente: { ...base.agente, versao: '0.19.0' },
    saude: {
      discos: [
        {
          nome: 'Disco 0 (SSD de teste)',
          falhaPrevista: true,
          temperaturaC: 41,
          horasLigado: 15234,
          desgastePercent: 7,
        },
      ],
      bateria: { capacidadeProjetoMWh: 50000, capacidadeAtualMWh: 20000, ciclos: 600 },
      falhas30d: { telasAzuis: 4, desligamentosInesperados: 1, errosDisco: 0, travamentos: 2 },
      windows: {
        ultimaAtualizacao: '2026-10-30',
        reinicioPendente: true,
        ativado: true,
        firewallLigado: true,
        bitlocker: 'desligado',
      },
      win11: { tpm2: false, secureBoot: true, uefi: true },
      uso: { diasLigado: 12, memoriaUsoPercent: 63, inicializacao: ['OneDrive', 'Teams'] },
    },
  };
}

/** Makes a customer and a machine with the given inventory, approves it and opens "Visão geral" of its record. */
async function abrirAFicha(
  page: Page,
  request: APIRequestContext,
  info: TestInfo,
  versao: string,
  dados: (nome: string) => object,
): Promise<void> {
  const nome = `PC-ESPEC-${info.project.name}-${Date.now().toString(36)}`;
  const impressao = randomBytes(32).toString('hex');
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Especificações');
  await page.goto(`/clientes/${cliente.id}`);

  // The code (screen), the fake installer and the fake agent's inventory.
  await page.getByRole('tab', { name: 'Implantação' }).click();
  await page.getByRole('button', { name: 'Gerar código de implantação' }).click();
  await page
    .getByRole('dialog', { name: 'Gerar código de implantação' })
    .getByRole('button', { name: 'Gerar código' })
    .click();
  const dialogo = page.getByRole('dialog', { name: 'Código de implantação', exact: true });
  const codigo = (await dialogo.getByText(/^IMPL(-[A-HJ-KM-NP-Z2-9]{4}){4}$/).textContent()) ?? '';
  await dialogo.getByRole('button', { name: 'Fechar' }).last().click();
  const r = await request.post('/api/agente/implantar', {
    data: { codigo, nome, impressao, versao },
  });
  expect(r.status()).toBe(201);
  const { token } = (await r.json()) as { token: string };
  const enviado = await request.post('/api/agente/inventario', {
    headers: { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao },
    data: {
      chaveEnvio: crypto.randomUUID(),
      coletadoEm: new Date().toISOString(),
      dados: dados(nome),
    },
  });
  expect(enviado.status()).toBe(200);

  // Approve it and open the record.
  await page.reload();
  await page.getByRole('button', { name: `Aprovar a máquina ${nome}` }).click();
  await page.getByRole('link', { name: new RegExp(nome) }).first().click();
  await page.getByRole('tab', { name: 'Visão geral' }).click();
}

test('Dados técnicos mostra processador, memória, placas de vídeo, discos, BIOS, sistema e antivírus', async ({
  page,
  request,
}, info) => {
  await abrirAFicha(page, request, info, '0.9.0', inventario);

  await expect(page.getByRole('heading', { name: 'Processador e memória' })).toBeVisible();
  await expect(page.getByText('Intel Core i5-11500')).toBeVisible();
  await expect(page.getByText('2,71 GHz')).toBeVisible();
  await expect(page.getByText('DDR4 · 3200 MHz', { exact: true })).toBeVisible();
  await expect(page.getByText('Pente 2')).toBeVisible();
  await expect(page.getByText('Intel(R) UHD Graphics 750')).toBeVisible();
  await expect(page.getByText(/NVIDIA GeForce RTX 3050/)).toBeVisible();
  await expect(page.getByText(/6 GB de memória/)).toBeVisible();
  await expect(page.getByText('0K3CM7').first()).toBeVisible();
  await expect(page.getByText('Dell Inc. 1.12.0')).toBeVisible();
  await expect(page.getByText('Microsoft Defender', { exact: false })).toBeVisible();
  await expect(page.getByText('Protegido')).toBeVisible();
  await expect(page.getByText('05/03/2024')).toBeVisible();
  // No program list and no service list in this tab: they stay behind "Ver inventário".
  await expect(page.getByText('Programa Interno XYZ')).toHaveCount(0);
  await expect(page.getByText('Spooler')).toHaveCount(0);
  // An agent older than 0.15.0 never said anything about monitors, type or connection: no group, no "undefined", just dashes.
  await expect(page.getByRole('heading', { name: 'Monitores' })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('undefined');
  await semRolagemHorizontal(page);
  await page.screenshot({
    path: `test-results/especificacoes-${info.project.name}.png`,
    fullPage: true,
  });
});

test('Dados técnicos mostra o tipo, os monitores, a conexão e os navegadores instalados do agente 0.15.0', async ({
  page,
  request,
}, info) => {
  await abrirAFicha(page, request, info, '0.15.0', inventarioAmpliado);

  await expect(page.getByText('Tipo de equipamento')).toBeVisible();
  await expect(page.getByText('Notebook', { exact: true })).toBeVisible();
  const monitores = page.getByRole('region', { name: 'Monitores' });
  await expect(monitores).toBeVisible();
  await expect(monitores.getByRole('listitem')).toHaveCount(2);
  const principal = monitores.getByRole('listitem').first();
  await expect(principal).toContainText('AUO');
  await expect(principal).toContainText('15,5"');
  await expect(principal).toContainText('1920 × 1080');
  await expect(principal).toContainText('144 Hz');
  await expect(principal).toContainText('principal');
  const segundo = monitores.getByRole('listitem').nth(1);
  await expect(segundo).toContainText('SAM S24F350');
  await expect(segundo).toContainText('1366 × 768');
  await expect(segundo).not.toContainText('Hz');
  await expect(page.getByText('Conexão de rede')).toBeVisible();
  await expect(page.getByText('Wi-Fi', { exact: true })).toBeVisible();
  // Browsers by name only; the other program stays out of the tab.
  await expect(page.getByText('Navegadores instalados')).toBeVisible();
  await expect(page.getByText('Google Chrome, Microsoft Edge')).toBeVisible();
  await expect(page.getByText('Programa Interno XYZ')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('undefined');
  await semRolagemHorizontal(page);
  await page.screenshot({
    path: `test-results/especificacoes-ampliadas-${info.project.name}.png`,
    fullPage: true,
  });
});

test('Dados técnicos mostra a saúde da máquina em palavras simples (agente 0.19.0)', async ({
  page,
  request,
}, info) => {
  await abrirAFicha(page, request, info, '0.19.0', inventarioComSaude);

  const saude = page.getByRole('region', { name: 'Saúde' });
  await expect(saude).toBeVisible();
  await expect(saude.getByText('Vai falhar: troque o HD/SSD e faça backup')).toBeVisible();
  await expect(saude.getByText(/7% da vida usada/)).toBeVisible();
  await expect(saude.getByText(/15\.234 h ligado/)).toBeVisible();
  await expect(saude.getByText('60% de desgaste · 600 ciclos')).toBeVisible();
  await expect(saude.getByText('Telas azuis (30 dias)')).toBeVisible();
  await expect(saude.getByText('Desligado (HD/SSD sem criptografia)')).toBeVisible();
  await expect(saude.getByText('Não: falta TPM 2.0')).toBeVisible();
  await expect(saude.getByText('12 dia(s) sem reiniciar')).toBeVisible();
  await expect(saude.getByText(/Iniciam com o Windows: OneDrive, Teams/)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('undefined');
  await semRolagemHorizontal(page);
  await page.screenshot({ path: `test-results/saude-${info.project.name}.png`, fullPage: true });
});

test('uma máquina de agente antigo avisa que a saúde vem com o agente atualizado', async ({
  page,
  request,
}, info) => {
  await abrirAFicha(page, request, info, '0.15.0', inventarioAmpliado);
  await expect(page.getByRole('region', { name: 'Saúde' })).toHaveCount(0);
  await expect(
    page.getByText(/aparece quando o agente for atualizado para a versão 0\.19\.0/),
  ).toBeVisible();
});
