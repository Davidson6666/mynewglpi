// The Frota page in a real browser, phone and desktop (docs/superpowers/plans/2026-11-28-painel-frota.md, task 3). The test database is shared
// with the other specs, so nothing here counts the whole fleet: the machines of THIS test are found through a customer made for it.
import { expect, test } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

async function envelhecerContato(maquinaId: string, dias: number) {
  const req = createRequire(new URL('../../api/package.json', import.meta.url));
  const pg = req('pg') as {
    Pool: new (o: { connectionString?: string }) => {
      query: (sql: string, valores: unknown[]) => Promise<unknown>;
      end: () => Promise<void>;
    };
  };
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_OWNER_URL });
  try {
    await pool.query(`update maquinas set ultimo_contato_em = now() - make_interval(days => $2) where id = $1`, [maquinaId, dias]);
  } finally {
    await pool.end();
  }
}

test('o gestor vê a frota, filtra as máquinas sem contato e o técnico não entra', async ({ page, request }, info) => {
  test.setTimeout(90_000);
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Frota');
  const origin = new URL(page.url()).origin;
  const detalhe = (await (await page.request.get(`/api/clientes/${cliente.id}`)).json()) as { unidades: { id: string }[] };

  async function maquinaComAgente(nome: string): Promise<string> {
    const m = await page.request.post('/api/maquinas', {
      data: { clienteId: cliente.id, unidadeId: detalhe.unidades[0]!.id, nome },
      headers: { origin },
    });
    expect(m.status(), await m.text()).toBe(201);
    const maquinaId = ((await m.json()) as { id: string }).id;
    const gerado = await page.request.post(`/api/maquinas/${maquinaId}/agente/codigo`, { data: {}, headers: { origin } });
    const { codigo } = (await gerado.json()) as { codigo: string };
    const impressao = randomBytes(32).toString('hex');
    const reg = await request.post('/api/agente/registrar', { data: { codigo, impressao, versao: '0.28.3' } });
    expect(reg.status(), await reg.text()).toBe(201);
    const { token } = (await reg.json()) as { token: string };
    const bat = await request.post('/api/agente/batimento', {
      headers: { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao },
      data: { versao: '0.28.3' },
    });
    expect(bat.status(), await bat.text()).toBe(200);
    return maquinaId;
  }

  const nomeOnline = `PC-FROTA-ON-${info.project.name}`;
  const nomeParada = `PC-FROTA-OFF-${info.project.name}`;
  await maquinaComAgente(nomeOnline);
  const idParada = await maquinaComAgente(nomeParada);
  await envelhecerContato(idParada, 3);

  // From the menu to the page.
  await page.goto('/');
  await page.getByRole('link', { name: 'Frota', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Frota', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Totais' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Por versão do agente' })).toContainText('Versão 0.28.3');
  await expect(page.getByRole('region', { name: 'Por cliente' })).toContainText(cliente.nome);

  // The list "Sem contato", narrowed to the customer of this test: only the stopped machine is in it.
  const sem = page.getByRole('region', { name: 'Sem contato' });
  await sem.getByLabel('Cliente').selectOption({ label: cliente.nome });
  await expect(sem).toContainText(nomeParada);
  await expect(sem).toContainText('Parou há 3 dias');
  await expect(sem).not.toContainText(nomeOnline);
  await sem.getByLabel('Parada há').selectOption('mais_7_dias');
  await expect(sem).toContainText('Nenhuma máquina com esse filtro.');
  await sem.getByLabel('Parada há').selectOption('mais_1_dia');
  await expect(sem).toContainText(nomeParada);
  await sem.getByLabel('Nome da máquina').fill('nao existe');
  await expect(sem).toContainText('Nenhuma máquina com esse filtro.');
  await semRolagemHorizontal(page);

  // A technician does not have the menu item and does not get the page.
  await page.context().clearCookies();
  await entrarComo(page, 'tecnico');
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Frota', exact: true })).toHaveCount(0);
  await page.goto('/frota');
  await expect(page.getByRole('heading', { name: 'Frota', exact: true })).toHaveCount(0);
});
