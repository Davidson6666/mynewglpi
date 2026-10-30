// The msinfo32 file (.nfo) in a real browser (2026-10-30): the gestor asks for it on the machine record, a FAKE agent (plain HTTP, like
// the Go one) picks the action up, sends the gzip and reports, the file shows in "Arquivos msinfo32" and downloads as the original
// XML. A technician without the permission sees neither the block nor the file. Both projects (celular and desktop).
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { criarClienteDeTeste, credenciais, entrarComo, semRolagemHorizontal } from './apoio';

const XML = '<?xml version="1.0"?>\n<MsInfo>\n  <Category name="Resumo do sistema"/>\n</MsInfo>\n';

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

test('a equipe pede o arquivo msinfo32, o agente envia e o gestor baixa o XML original', async ({
  page,
  request,
}, info) => {
  const nome = `PC-NFO-${info.project.name}-${Date.now().toString(36)}`;
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Arquivo msinfo32');
  const headers = await maquinaOnline(page, request, nome, cliente.id);
  const idDaMaquina = page.url().split('/maquinas/')[1] ?? '';

  // The customer switch for remote actions (off at first).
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

  // The block is there, with the fixed warning and an empty list.
  await page.goto(`/maquinas/${idDaMaquina}`);
  await page.getByRole('tab', { name: 'Ações' }).click();
  const bloco = page.getByRole('region', { name: 'Arquivos msinfo32' });
  await expect(bloco).toBeVisible();
  await expect(
    bloco.getByText(/programas em execução, variáveis de ambiente e nomes de usuários/),
  ).toBeVisible();
  await expect(bloco.getByText(/Nenhum arquivo ainda/)).toBeVisible();
  await semRolagemHorizontal(page);

  // The request, with the confirmation that says how long it takes.
  await page.getByRole('button', { name: 'Gerar arquivo msinfo32 (.nfo)' }).click();
  const confirmar = page.getByRole('dialog', { name: 'Gerar arquivo msinfo32 (.nfo)?' });
  await expect(confirmar.getByText(/Leva de 3 a 8 minutos/)).toBeVisible();
  await confirmar.getByRole('button', { name: 'Confirmar' }).click();
  const historico = page.getByRole('region', { name: 'Histórico de ações' });
  await expect(historico.getByText('Aguardando o agente')).toBeVisible();

  // The fake agent picks it up, sends the gzip of the file and reports.
  const recebida = (await (
    await request.get('/api/agente/acoes?espera=0', { headers })
  ).json()) as { acoes: { id: string; acao: string }[] };
  expect(recebida.acoes).toHaveLength(1);
  expect(recebida.acoes[0]?.acao).toBe('gerar_nfo');
  const acaoId = recebida.acoes[0]?.id ?? '';
  const gz = gzipSync(Buffer.from(XML));
  const envio = await request.post(`/api/agente/acoes/${acaoId}/nfo`, {
    headers: { ...headers, 'content-type': 'application/gzip' },
    data: gz,
  });
  expect(envio.status()).toBe(201);
  const relato = await request.post(`/api/agente/acoes/${acaoId}/resultado`, {
    headers,
    data: {
      resultado: 'concluida',
      codigo: 'enviado',
      numeros: { bytes: XML.length, bytesCompactados: gz.length },
    },
  });
  expect(relato.status()).toBe(200);

  // The file shows in the list and the download is the original XML, as an attachment.
  await page.reload();
  await page.getByRole('tab', { name: 'Ações' }).click();
  const lista = page.getByRole('region', { name: 'Arquivos msinfo32' });
  const baixar = lista.getByRole('link', { name: 'Baixar' });
  await expect(baixar).toHaveCount(1);
  await expect(lista.getByText(/pedido por/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Histórico de ações' })).toContainText('Concluída');
  await semRolagemHorizontal(page);
  const href = (await baixar.getAttribute('href')) ?? '';
  expect(href).toMatch(new RegExp(`^/api/maquinas/${idDaMaquina}/nfo/[0-9a-f-]{36}/arquivo$`));
  const arquivo = await page.request.get(href);
  expect(arquivo.status()).toBe(200);
  expect(arquivo.headers()['content-disposition']).toMatch(/^attachment; filename=".+\.nfo"$/);
  expect(arquivo.headers()['x-content-type-options']).toBe('nosniff');
  expect(await arquivo.text()).toBe(XML);
  await lista.screenshot({ path: info.outputPath(`arquivos-nfo-${info.project.name}.png`) });

  // The technician has no `baixar_nfo`: the server refuses the list and the file (the screen is covered by the next test).
  await page.context().clearCookies();
  await entrarComo(page, 'tecnico');
  expect(
    (await page.request.get(`/api/maquinas/${idDaMaquina}/nfo`)).status(),
  ).toBeGreaterThanOrEqual(400);
  expect((await page.request.get(href)).status()).toBeGreaterThanOrEqual(400);
});

test('técnico sem a permissão não vê o bloco de arquivos msinfo32 numa máquina qualquer', async ({
  page,
}) => {
  await entrarComo(page, 'tecnico');
  await page.goto(`/maquinas/${credenciais().maquinaId}`);
  await page.getByRole('tab', { name: 'Ações' }).click();
  await expect(page.getByRole('region', { name: 'Histórico de ações' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Arquivos msinfo32' })).toHaveCount(0);
});
