// The network map in a real browser (David, 2026-11-14): the "Rede" tab lists the machines and the network equipment by unit and sector,
// warns about repeated IPs, and an equipment without a place gets one in the customer sheet and moves into its unit. Both projects
// (celular and desktop); no horizontal scroll.
import { expect, test, type Page } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

async function prepararRede(page: Page) {
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Rede');
  const origin = new URL(page.url()).origin;
  const detalhe = (await (await page.request.get(`/api/clientes/${cliente.id}`)).json()) as {
    unidades: { id: string }[];
  };
  const unidadeId = detalhe.unidades[0]!.id;
  for (const [nome, ip] of [
    ['PC-REDE-1', '192.168.0.10'],
    ['PC-REDE-2', '192.168.0.10'],
    ['PC-REDE-3', '192.168.0.11'],
  ] as const) {
    const r = await page.request.post('/api/maquinas', {
      data: { clienteId: cliente.id, unidadeId, nome, ipInterno: ip },
      headers: { origin },
    });
    expect(r.status(), await r.text()).toBe(201);
  }
  const ficha = await page.request.put(`/api/clientes/${cliente.id}/ficha`, {
    headers: { origin },
    data: {
      geral: {},
      contatos: [],
      ativos: [
        {
          tipo: 'roteador',
          nome: 'Roteador geral',
          ipAcesso: '192.168.0.11',
          unidadeId,
          setorId: null,
        },
        { tipo: 'access_point', nome: 'AP do corredor', ipAcesso: '192.168.0.50' },
      ],
      extras: [],
    },
  });
  expect(ficha.status(), await ficha.text()).toBe(200);
  return { cliente, unidadeId };
}

test('a aba Rede lista por unidade, avisa de IP repetido e mostra o equipamento sem local', async ({
  page,
}) => {
  const { cliente } = await prepararRede(page);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Rede' }).click();

  // The warnings: two machines with the same IP, and one machine with the IP of the router.
  await expect(page.getByText('IP repetido na mesma unidade')).toBeVisible();
  await expect(page.getByText(/192\.168\.0\.10 está em PC-REDE-1 e PC-REDE-2/)).toBeVisible();
  await expect(page.getByText('IP igual ao de um equipamento de rede')).toBeVisible();

  // The unit with its machines and the router (it has the unit, no sector); the access point has no place.
  const matriz = page.getByRole('region', { name: /Matriz: Sem setor/ });
  await expect(matriz.getByText('PC-REDE-1')).toBeVisible();
  await expect(matriz.getByText('PC-REDE-3')).toBeVisible();
  await expect(matriz.getByText('Roteador geral')).toBeVisible();
  const semLocal = page.getByRole('region', { name: 'Equipamentos sem local definido' });
  await expect(semLocal.getByText('AP do corredor')).toBeVisible();
  await expect(semLocal.getByText('Roteador geral')).toHaveCount(0);
  await semRolagemHorizontal(page);
});

test('escolher a unidade do equipamento na ficha tira ele de "sem local" e põe na unidade', async ({
  page,
}) => {
  const { cliente } = await prepararRede(page);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Ficha do cliente' }).click();
  const unidadeDoAp = page.getByLabel('Unidade onde está').nth(1);
  await expect(unidadeDoAp).toHaveValue('');
  await unidadeDoAp.selectOption({ label: 'Matriz' });
  await expect(page.getByLabel('Setor onde está').nth(1)).toBeEnabled();
  await page.getByRole('button', { name: 'Salvar ficha' }).click();
  await expect(page.getByText('Ficha salva.')).toBeVisible();

  await page.getByRole('tab', { name: 'Rede' }).click();
  const matriz = page.getByRole('region', { name: /Matriz: Sem setor/ });
  await expect(matriz.getByText('AP do corredor')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Equipamentos sem local definido' })).toHaveCount(
    0,
  );
  await semRolagemHorizontal(page);
});
