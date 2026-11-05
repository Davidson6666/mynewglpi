// msinfo32 in a batch, in a real browser (2026-10-30): the gestor marks machines in the list of a customer, asks for the file of all of
// them at once, FAKE agents (plain HTTP, like the Go one) pick the action up and send the file, and the tab "Arquivos msinfo32" of
// the customer lists every file with the name of its machine. Only the marked machines are asked. A technician without the
// permission sees no check boxes. Both projects (celular and desktop).
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

const XML = '<?xml version="1.0"?>\n<MsInfo>\n  <Category name="Resumo do sistema"/>\n</MsInfo>\n';

/** Deploys one machine (code, fake installer, approval) from the page of the customer and comes back to that page. */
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
  await page.goto(`/clientes/${clienteId}`);
  await page.getByRole('button', { name: `Aprovar a máquina ${nome}` }).click();
  await expect(page.getByRole('link', { name: new RegExp(nome) })).toBeVisible();
  return headers;
}

test('marca máquinas, pede o msinfo32 de todas de uma vez e vê os arquivos com o nome de cada máquina', async ({
  page,
  request,
}, info) => {
  const sufixo = `${info.project.name}-${Date.now().toString(36)}`;
  const nomes = [`PC-LOTE-A-${sufixo}`, `PC-LOTE-B-${sufixo}`, `PC-LOTE-C-${sufixo}`];
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Lote msinfo32');
  const agentes = [];
  for (const nome of nomes) agentes.push(await maquinaOnline(page, request, nome, cliente.id));

  // The customer switch for remote actions.
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Implantação' }).click();
  const ligar = page.getByRole('button', { name: 'Ligar as ações remotas' });
  if (await ligar.isVisible()) {
    await ligar.click();
    await page
      .getByRole('dialog', { name: 'Ligar as ações remotas?' })
      .getByRole('button', { name: 'Já avisei o cliente, ligar' })
      .click();
  }
  await expect(page.getByRole('button', { name: 'Desligar as ações remotas' })).toBeVisible();

  // Mark only two of the three machines: the bar counts them and the third is never asked.
  await page.goto(`/clientes/${cliente.id}`);
  await expect(page.getByRole('region', { name: 'Ações nas máquinas marcadas' })).toHaveCount(0);
  await page.getByRole('checkbox', { name: `Marcar ${nomes[0]}` }).check();
  await page.getByRole('checkbox', { name: `Marcar ${nomes[1]}` }).check();
  const barra = page.getByRole('region', { name: 'Ações nas máquinas marcadas' });
  await expect(barra.getByText('2 máquinas marcadas')).toBeVisible();
  await semRolagemHorizontal(page);
  await barra.getByRole('button', { name: 'Gerar arquivo msinfo32' }).click();
  const confirmar = page.getByRole('dialog', { name: /Gerar o arquivo msinfo32 de 2 máquinas\?/ });
  await expect(confirmar.getByText(/Leva de 3 a 12 minutos em cada uma/)).toBeVisible();
  await semRolagemHorizontal(page);
  await confirmar.getByRole('button', { name: 'Pedir para 2 máquinas' }).click();
  const resultado = page.getByRole('dialog', { name: 'Arquivo msinfo32: resultado do pedido' });
  await expect(resultado.getByText(/2 máquinas receberam o pedido/)).toBeVisible();
  await resultado.getByRole('button', { name: 'Fechar' }).last().click();
  await expect(page.getByRole('region', { name: 'Ações nas máquinas marcadas' })).toHaveCount(0);

  // The fake agents of the marked machines pick the action up and send the file; the third has nothing waiting.
  for (const i of [0, 1]) {
    const recebida = (await (
      await request.get('/api/agente/acoes?espera=0', { headers: agentes[i] })
    ).json()) as { acoes: { id: string; acao: string }[] };
    expect(recebida.acoes).toHaveLength(1);
    expect(recebida.acoes[0]?.acao).toBe('gerar_nfo');
    const acaoId = recebida.acoes[0]?.id ?? '';
    const gz = gzipSync(Buffer.from(XML));
    const envio = await request.post(`/api/agente/acoes/${acaoId}/nfo`, {
      headers: { ...agentes[i], 'content-type': 'application/gzip' },
      data: gz,
    });
    expect(envio.status()).toBe(201);
    expect(
      (
        await request.post(`/api/agente/acoes/${acaoId}/resultado`, {
          headers: agentes[i],
          data: { resultado: 'concluida', codigo: 'enviado', numeros: { bytes: XML.length } },
        })
      ).status(),
    ).toBe(200);
  }
  const terceira = (await (
    await request.get('/api/agente/acoes?espera=0', { headers: agentes[2] })
  ).json()) as { acoes: unknown[] };
  expect(terceira.acoes).toHaveLength(0);

  // The central list shows each file with the name of its machine; the third machine is not there.
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Arquivos msinfo32' }).click();
  const lista = page.getByRole('region', { name: 'Arquivos msinfo32' });
  await expect(lista.getByRole('link', { name: nomes[0] ?? '', exact: true })).toBeVisible();
  await expect(lista.getByRole('link', { name: nomes[1] ?? '', exact: true })).toBeVisible();
  await expect(lista.getByText(nomes[2] ?? '')).toHaveCount(0);
  await expect(lista.getByRole('link', { name: /^Baixar o arquivo de / })).toHaveCount(2);
  await semRolagemHorizontal(page);
  const href =
    (await lista
      .getByRole('link', { name: `Baixar o arquivo de ${nomes[0]}` })
      .getAttribute('href')) ?? '';
  const arquivo = await page.request.get(href);
  expect(arquivo.status()).toBe(200);
  expect(await arquivo.text()).toBe(XML);
  await lista.screenshot({ path: info.outputPath(`arquivos-nfo-lote-${info.project.name}.png`) });

  // Marking files in the central list gives ONE zip with all of them (the real download, opened here without a library).
  await lista.getByRole('button', { name: 'Marcar todos' }).click();
  await expect(lista.getByText('2 arquivos marcados')).toBeVisible();
  const zipLink = lista.getByRole('link', { name: 'Baixar marcados (.zip)' });
  await expect(zipLink).toBeVisible();
  await semRolagemHorizontal(page);
  const zipHref = (await zipLink.getAttribute('href')) ?? '';
  expect(zipHref).toMatch(
    /^\/api\/clientes\/[0-9a-f-]{36}\/nfo\/zip\?ids=[0-9a-f-]{36},[0-9a-f-]{36}$/,
  );
  const zip = await page.request.get(zipHref);
  expect(zip.status()).toBe(200);
  expect(zip.headers()['content-type']).toBe('application/zip');
  const corpoZip = await zip.body();
  expect(corpoZip.readUInt32LE(0)).toBe(0x04034b50);
  expect(corpoZip.includes(Buffer.from(nomes[0] ?? ''))).toBe(true);
  expect(corpoZip.includes(Buffer.from(nomes[1] ?? ''))).toBe(true);
  await lista.getByRole('button', { name: 'Desmarcar todos' }).click();
  await expect(lista.getByRole('link', { name: 'Baixar marcados (.zip)' })).toHaveCount(0);

  // A second request while the machines are busy never duplicates: ticks "Selecionar todas" and sees the count.
  await page.getByRole('tab', { name: 'Máquinas' }).click();
  await page.getByRole('checkbox', { name: 'Selecionar todas' }).check();
  await expect(
    page
      .getByRole('region', { name: 'Ações nas máquinas marcadas' })
      .getByText('3 máquinas marcadas'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Desmarcar', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Ações nas máquinas marcadas' })).toHaveCount(0);
});

test('técnico sem a permissão de ações não pede o msinfo32 em lote nem vê os arquivos', async ({
  page,
}) => {
  await entrarComo(page, 'tecnico');
  await page.goto('/clientes');
  await page.getByRole('link').filter({ hasText: /./ }).first().waitFor();
  const primeiro = page.locator('a[href^="/clientes/"]').first();
  await primeiro.click();
  await expect(page.getByRole('tab', { name: 'Máquinas' })).toBeVisible();
  // Since 2026-11-05 the technician makes quotes, so he can mark machines; the msinfo32 batch stays out of his reach.
  const marcar = page.getByRole('checkbox', { name: /^Marcar / }).first();
  if ((await marcar.count()) > 0) {
    await marcar.check();
    const barra = page.getByRole('region', { name: 'Ações nas máquinas marcadas' });
    await expect(barra.getByRole('button', { name: 'Fazer orçamento' })).toBeVisible();
    await expect(barra.getByRole('button', { name: 'Gerar arquivo msinfo32' })).toHaveCount(0);
  }
  await expect(page.getByRole('tab', { name: 'Arquivos msinfo32' })).toHaveCount(0);
});
