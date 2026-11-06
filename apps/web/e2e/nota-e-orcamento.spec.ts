// The machine score and the upgrade quote in a real browser (2026-11-05; docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md).
// Two machines with FAKE agents (plain HTTP) send their inventory: a weak one and a good one. The team sees the score in the list and
// in the "needs attention" block, reads the reasons on the record, marks machines, makes a quote from the suggestions, edits a price,
// sends it (editing locks) and downloads the PDF. Both projects (celular and desktop).
import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

const GB = 1024 ** 3;

function inventario(nome: string, fraca: boolean) {
  return {
    agente: { versao: '0.18.1', segundosAtivo: 60 },
    maquina: { nome, fabricante: 'Dell Inc.', modelo: 'OptiPlex', numeroSerie: null },
    sistema: {
      nome: fraca ? 'Microsoft Windows 10 Pro' : 'Microsoft Windows 11 Pro',
      versao: '22H2',
      build: '19045',
      arquitetura: 'x64',
      antivirus: { estado: 'protegido', produtos: ['Microsoft Defender'] },
    },
    hardware: {
      processador: { modelo: 'Intel Core i5', nucleos: 4 },
      memoriaTotalBytes: (fraca ? 4 : 16) * GB,
      discos: [
        {
          nome: 'C:',
          tipo: fraca ? 'hdd' : 'ssd',
          tamanhoBytes: 500 * GB,
          livreBytes: (fraca ? 30 : 300) * GB,
          numeroSerie: null,
        },
      ],
    },
    rede: { macPrincipal: null, ipv4: ['192.168.50.10'] },
    software: [],
    servicos: [],
    anydesk: { id: null },
  };
}

/** Deploys a machine from the customer page, approves it, and sends its inventory. */
async function maquinaComInventario(
  page: Page,
  request: APIRequestContext,
  clienteId: string,
  nome: string,
  fraca: boolean,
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
    data: { codigo, nome, impressao, versao: '0.18.1' },
  });
  expect(r.status()).toBe(201);
  const { token } = (await r.json()) as { token: string };
  const headers = { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao };
  expect(
    (await request.post('/api/agente/batimento', { headers, data: { versao: '0.18.1' } })).status(),
  ).toBe(200);
  const inv = await request.post('/api/agente/inventario', {
    headers,
    data: {
      chaveEnvio: crypto.randomUUID(),
      coletadoEm: new Date().toISOString(),
      dados: inventario(nome, fraca),
    },
  });
  expect(inv.status(), await inv.text()).toBeLessThan(300);
  await page.goto(`/clientes/${clienteId}`);
  await page.getByRole('button', { name: `Aprovar a máquina ${nome}` }).click();
  await expect(page.getByRole('link', { name: new RegExp(nome) }).first()).toBeVisible();
}

test('nota na lista e na ficha, orçamento das máquinas marcadas, envio e PDF', async ({
  page,
  request,
}, info) => {
  const sufixo = `${info.project.name}-${Date.now().toString(36)}`;
  const fraca = `PC-FRACA-${sufixo}`;
  const boa = `PC-BOA-${sufixo}`;
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Nota e orçamento');
  await maquinaComInventario(page, request, cliente.id, fraca, true);
  await maquinaComInventario(page, request, cliente.id, boa, false);

  // The list: each machine with its score, and the block of the ones that need attention.
  await page.goto(`/clientes/${cliente.id}`);
  await expect(page.getByLabel(`Nota de ${fraca}: 25, Precisa de cuidado`).first()).toBeVisible();
  await expect(page.getByLabel(`Nota de ${boa}: 100, Bom`).first()).toBeVisible();
  const atencao = page.getByRole('region', { name: 'Máquinas que mais precisam de atenção' });
  await expect(atencao.getByRole('link', { name: new RegExp(fraca) })).toBeVisible();
  await expect(atencao.getByText(boa)).toHaveCount(0);
  await semRolagemHorizontal(page);

  // The record: the score, the reasons and the suggestions.
  await atencao.getByRole('link', { name: new RegExp(fraca) }).click();
  const bloco = page.getByRole('region', { name: 'Nota da máquina' });
  await expect(bloco.getByText('25', { exact: true })).toBeVisible();
  await expect(bloco.getByText('Precisa de cuidado')).toBeVisible();
  await expect(bloco.getByText('Trocar o HD por um SSD.')).toBeVisible();
  await bloco.screenshot({ path: info.outputPath(`nota-${info.project.name}.png`) });

  // The machine report (laudo): a PDF from the same block, audited.
  const hrefLaudo =
    (await bloco.getByRole('link', { name: 'Baixar laudo' }).getAttribute('href')) ?? '';
  expect(hrefLaudo).toMatch(/^\/api\/maquinas\/[0-9a-f-]+\/laudo$/);
  const laudo = await page.request.get(hrefLaudo);
  expect(laudo.status()).toBe(200);
  expect(laudo.headers()['content-type']).toBe('application/pdf');
  expect(laudo.headers()['content-disposition']).toMatch(/^attachment; filename="laudo-/);
  expect((await laudo.body()).subarray(0, 4).toString()).toBe('%PDF');
  await semRolagemHorizontal(page);

  // Mark both machines and make the quote.
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('checkbox', { name: `Marcar ${fraca}` }).check();
  await page.getByRole('checkbox', { name: `Marcar ${boa}` }).check();
  await page
    .getByRole('region', { name: 'Ações nas máquinas marcadas' })
    .getByRole('button', { name: 'Fazer orçamento' })
    .click();
  await expect(page.getByRole('heading', { name: 'Orçamento nº 1', level: 1 })).toBeVisible();
  const itens = page.getByRole('list', { name: 'Itens do orçamento' });
  await expect(itens.getByRole('listitem')).toHaveCount(4);
  await expect(page.getByLabel('Descrição do item 1')).toHaveValue(/./);
  await semRolagemHorizontal(page);

  // Edit: one price, a new item, save; the total follows.
  await page.getByLabel('Valor unitário do item 1 (R$)').fill('199,90');
  await page.getByRole('button', { name: 'Adicionar item' }).click();
  await page.getByLabel('Descrição do item 5').fill('Mão de obra');
  await page.getByLabel('Valor unitário do item 5 (R$)').fill('80');
  await page.getByRole('button', { name: 'Salvar orçamento' }).click();
  await expect(page.getByText('Orçamento salvo.')).toBeVisible();
  await expect(page.getByText(/Total:\s*R\$\s*279,90/)).toBeVisible();
  await page.screenshot({
    path: info.outputPath(`orcamento-${info.project.name}.png`),
    fullPage: true,
  });

  // Sent to the customer: editing locks; the PDF downloads.
  await page.getByRole('button', { name: 'Marcar como enviado ao cliente' }).click();
  await expect(page.getByText('Enviado ao cliente', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Descrição do item 1')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Salvar orçamento' })).toHaveCount(0);
  const href = (await page.getByRole('link', { name: 'Baixar PDF' }).getAttribute('href')) ?? '';
  const pdf = await page.request.get(href);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()['content-type']).toBe('application/pdf');
  await semRolagemHorizontal(page);

  // The customer tab lists it.
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Orçamentos' }).click();
  const lista = page.getByRole('region', { name: 'Orçamentos' });
  await expect(lista.getByRole('link', { name: /nº 1/ })).toBeVisible();
  await expect(lista.getByText('Enviado ao cliente')).toBeVisible();
  await semRolagemHorizontal(page);
});
