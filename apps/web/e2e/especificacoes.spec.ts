// The technical data of a machine in a real browser (2026-10-26): processor and memory with its modules, video adapters, disks,
// board and BIOS, system and antivirus, all in "Dados técnicos". The machine is made the new way (deployment code, a fake
// installer, approval), so the test needs no machine prepared by the seed. Both projects (celular and desktop).
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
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
    software: [{ nome: 'Google Chrome', versao: '130.0.0.0', editor: 'Google LLC' }],
    servicos: [{ nome: 'Spooler', estado: 'rodando' }],
    anydesk: { id: null },
  };
}

test('Dados técnicos mostra processador, memória, placas de vídeo, discos, BIOS, sistema e antivírus', async ({
  page,
  request,
}, info) => {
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
    data: { codigo, nome, impressao, versao: '0.9.0' },
  });
  expect(r.status()).toBe(201);
  const { token } = (await r.json()) as { token: string };
  const enviado = await request.post('/api/agente/inventario', {
    headers: { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao },
    data: {
      chaveEnvio: crypto.randomUUID(),
      coletadoEm: new Date().toISOString(),
      dados: inventario(nome),
    },
  });
  expect(enviado.status()).toBe(200);

  // Approve it and open the record.
  await page.reload();
  await page.getByRole('button', { name: `Aprovar a máquina ${nome}` }).click();
  await page.getByRole('link', { name: new RegExp(nome) }).click();
  await page.getByRole('tab', { name: 'Visão geral' }).click();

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
  await expect(page.getByText('Google Chrome')).toHaveCount(0);
  await expect(page.getByText('Spooler')).toHaveCount(0);
  await semRolagemHorizontal(page);
  await page.screenshot({
    path: `test-results/especificacoes-${info.project.name}.png`,
    fullPage: true,
  });
});
