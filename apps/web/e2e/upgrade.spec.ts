// The machine report in a real browser (David, 2026-11-15): the "Upgrade" tab of a machine with the verdict, the recommendations with the price from the
// table, the memory kind the technician corrects, and the "Preços" page where the team fills the table. Both projects (celular and desktop); no
// horizontal scroll.
import { expect, test } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

const GB = 1024 ** 3;

test('o veredito, o preço da tabela e a correção do tipo de memória', async ({ page }, info) => {
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Upgrade');
  const origin = new URL(page.url()).origin;
  const detalhe = (await (await page.request.get(`/api/clientes/${cliente.id}`)).json()) as {
    unidades: { id: string }[];
  };
  const nome = `NOTE-UPG-${info.project.name}`;
  const m = await page.request.post('/api/maquinas', {
    data: { clienteId: cliente.id, unidadeId: detalhe.unidades[0]!.id, nome },
    headers: { origin },
  });
  expect(m.status(), await m.text()).toBe(201);
  const maquinaId = ((await m.json()) as { id: string }).id;

  // The agent reports an old notebook with a soldered processor, 4 GB and an HD.
  const gerado = await page.request.post(`/api/maquinas/${maquinaId}/agente/codigo`, {
    data: {},
    headers: { origin },
  });
  const { codigo } = (await gerado.json()) as { codigo: string };
  const impressao = (info.project.name === 'celular' ? 'a' : 'b').repeat(64);
  const reg = await page.request.post('/api/agente/registrar', {
    data: { codigo, impressao, versao: '0.23.0' },
  });
  expect(reg.status(), await reg.text()).toBe(201);
  const { token } = (await reg.json()) as { token: string };
  const inv = await page.request.post('/api/agente/inventario', {
    headers: { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao },
    data: {
      chaveEnvio: crypto.randomUUID(),
      coletadoEm: new Date().toISOString(),
      dados: {
        agente: { versao: '0.23.0', segundosAtivo: 60 },
        maquina: {
          nome,
          fabricante: 'Dell',
          modelo: 'Latitude 3440',
          numeroSerie: null,
          tipoEquipamento: 'notebook',
        },
        sistema: {
          nome: 'Microsoft Windows 10 Pro',
          versao: '22H2',
          build: '19045',
          arquitetura: 'x64',
          antivirus: { estado: 'protegido', produtos: ['Microsoft Defender'] },
        },
        hardware: {
          processador: { modelo: 'Intel(R) Core(TM) i5-4200U CPU @ 1.60GHz', nucleos: 2 },
          memoriaTotalBytes: 4 * GB,
          memoriaModulos: [
            {
              capacidadeBytes: 4 * GB,
              tipo: null,
              velocidadeMhz: null,
              fabricante: null,
              partNumber: null,
            },
          ],
          discos: [
            {
              nome: 'C:',
              tipo: 'hdd',
              tamanhoBytes: 500 * GB,
              livreBytes: 200 * GB,
              numeroSerie: null,
            },
          ],
        },
        rede: { macPrincipal: null, ipv4: ['192.168.0.20'] },
        software: [],
        servicos: [],
        anydesk: { id: null },
      },
    },
  });
  expect(inv.status(), await inv.text()).toBe(200);

  // The team fills one price in the page "Preços".
  await page.goto('/precos');
  await expect(page.getByRole('heading', { name: 'Preços de referência' })).toBeVisible();
  const linha = page.getByRole('listitem').filter({ hasText: 'Notebook novo, nível de entrada' });
  await linha.getByLabel('Mínimo (R$)').fill('2500,00');
  await linha.getByLabel('Mediano (R$)').fill('3000,00');
  await linha.getByLabel('Máximo (R$)').fill('3500,00');
  await linha.getByLabel('Lojas').fill('4');
  await linha.getByRole('button', { name: 'Salvar' }).click();
  await expect(linha.getByText(/Mediano R\$\s?3\.000,00/)).toBeVisible();
  await semRolagemHorizontal(page);

  // The tab Upgrade of the machine.
  await page.goto(`/maquinas/${maquinaId}`);
  await page.getByRole('tab', { name: 'Upgrade' }).click();
  await expect(page.getByRole('heading', { name: /Trocar a máquina/ })).toBeVisible();
  await expect(page.getByText(/Confiança média/)).toBeVisible();
  const rec = page.getByRole('listitem').filter({ hasText: 'Comprar um notebook novo' });
  await expect(rec.getByText(/R\$\s?3\.000,00/)).toBeVisible();
  await expect(page.getByText(/deduzido do processador/)).toBeVisible();
  await expect(page.getByText(/slots de memória/)).toBeVisible();

  // The technician corrects the memory kind.
  await page.getByLabel('Corrigir o tipo de memória').selectOption('DDR4');
  await expect(page.getByText(/informado pelo técnico/)).toBeVisible();

  // The list of machines of the customer: the badge and the filter by verdict.
  await page.goto(`/clientes/${cliente.id}`);
  const linhaDaLista = page
    .getByRole('link', { name: new RegExp(nome) })
    .filter({ hasText: 'Trocar a máquina' });
  await expect(linhaDaLista.getByText('Trocar a máquina')).toBeVisible();
  await page.getByLabel('Upgrade').selectOption({ label: 'Vale a pena manter' });
  await expect(
    page.getByRole('link', { name: new RegExp(nome) }).filter({ hasText: 'Trocar a máquina' }),
  ).toHaveCount(0);
  await page.getByLabel('Upgrade').selectOption({ label: 'Trocar a máquina' });
  await expect(
    page.getByRole('link', { name: new RegExp(nome) }).filter({ hasText: 'Trocar a máquina' }),
  ).toBeVisible();
  await semRolagemHorizontal(page);
});
