// Stage 6: the knowledge base in a real browser (celular and desktop). A technician writes an internal article; only the manager
// publishes it (the system refuses an IP in the text); the customer, opening a ticket, is suggested the PUBLIC article and reads it,
// and never sees an internal one. No horizontal scroll.
import { expect, test } from '@playwright/test';
import { entrarComo, semRolagemHorizontal } from './apoio';

test('o técnico escreve um artigo interno, o gestor publica (e o sistema recusa um IP), e o cliente recebe a sugestão ao abrir um chamado', async ({
  page,
}, testInfo) => {
  const marca = `zzartigo${testInfo.project.name}`;
  const titulo = `Impressora ${marca} não imprime`;

  // ---- The technician writes it ----
  await entrarComo(page, 'tecnico');
  await page.goto('/artigos');
  await expect(page.getByRole('heading', { name: 'Base de conhecimento', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'Novo artigo' }).click();
  await page.getByLabel('Título', { exact: true }).fill(titulo);
  await page
    .getByLabel('Texto', { exact: true })
    .fill('Reinicie o serviço de impressão.\nLimpe a fila.');
  await page.getByRole('button', { name: 'Criar artigo' }).click();
  await expect(page.getByRole('heading', { name: titulo, level: 1 })).toBeVisible();
  await expect(page.getByText('Interno: só a equipe')).toBeVisible();
  // The technician does not publish.
  await expect(page.getByRole('button', { name: 'Publicar para os clientes' })).toHaveCount(0);
  await expect(page.getByText('peça a quem pode publicar')).toBeVisible();
  // An edit not saved yet holds the other actions.
  await page
    .getByLabel('Texto', { exact: true })
    .fill('Reinicie o serviço de impressão.\nLimpe a fila e teste.');
  await expect(page.getByRole('button', { name: 'Marcar como revisado' })).toBeDisabled();
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('button', { name: 'Marcar como revisado' })).toBeEnabled();
  await expect(page.getByRole('region', { name: 'Versões anteriores' })).toContainText('Versão 1');
  await semRolagemHorizontal(page);

  // ---- The manager: refuses an IP, then publishes ----
  await page.context().clearCookies();
  await entrarComo(page, 'gestor');
  await page.goto('/artigos');
  await page.getByLabel('Buscar no título e no texto').fill(marca);
  await page.getByRole('link', { name: new RegExp(marca) }).click();
  await page
    .getByLabel('Texto', { exact: true })
    .fill('Acesse o roteador em 192.168.0.1 e reinicie.');
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Versão 2')).toBeVisible();
  await page.getByRole('button', { name: 'Publicar para os clientes' }).click();
  await expect(page.getByText('um endereço de rede (IP)')).toBeVisible();
  await expect(page.getByText('Interno: só a equipe')).toBeVisible();
  await page
    .getByLabel('Texto', { exact: true })
    .fill('Reinicie o serviço de impressão.\nLimpe a fila e teste.');
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Versão 3')).toBeVisible();
  await page.getByRole('button', { name: 'Publicar para os clientes' }).click();
  await expect(page.getByText('Público: o cliente lê no portal')).toBeVisible();
  await semRolagemHorizontal(page);

  // ---- The customer: the suggestion appears while typing the title ----
  await page.context().clearCookies();
  await entrarComo(page, 'cliente');
  await page.goto('/meus-chamados/novo');
  await page.getByLabel('Título curto').fill(`impressora ${marca}`);
  const sugestoes = page.getByRole('region', { name: 'Artigos que podem ajudar' });
  await expect(sugestoes).toBeVisible();
  await expect(sugestoes.getByRole('link', { name: titulo })).toBeVisible();
  await expect(sugestoes).toContainText('você pode abrir o chamado mesmo assim');
  await semRolagemHorizontal(page);
  await sugestoes.getByRole('link', { name: titulo }).click();
  await expect(page.getByRole('heading', { name: titulo, level: 1 })).toBeVisible();
  await expect(page.getByRole('article')).toContainText('Limpe a fila e teste.');
  await semRolagemHorizontal(page);
});

test('um artigo interno nunca é sugerido ao cliente, nem digitando o título inteiro', async ({
  page,
}, testInfo) => {
  const marca = `zzinterno${testInfo.project.name}`;
  const titulo = `Segredo ${marca} do roteador`;
  await entrarComo(page, 'tecnico');
  await page.goto('/artigos/novo');
  await page.getByLabel('Título', { exact: true }).fill(titulo);
  await page.getByLabel('Texto', { exact: true }).fill('Só a equipe lê isto.');
  await page.getByRole('button', { name: 'Criar artigo' }).click();
  await expect(page.getByRole('heading', { name: titulo, level: 1 })).toBeVisible();

  await page.context().clearCookies();
  await entrarComo(page, 'cliente');
  await page.goto('/meus-chamados/novo');
  await page.getByLabel('Título curto').fill(titulo.slice(0, 75));
  // Give the search time to answer (it waits half a second after the last key), then check that nothing was suggested.
  await page.waitForResponse((r) => r.url().includes('/api/portal/artigos') && r.status() === 200);
  await expect(page.getByRole('region', { name: 'Artigos que podem ajudar' })).toHaveCount(0);
});

test('o gestor vê no painel os artigos para revisar e o cliente não tem a base de conhecimento da equipe', async ({
  page,
}) => {
  await entrarComo(page, 'gestor');
  await page.goto('/painel');
  await expect(page.getByRole('region', { name: 'Artigos para revisar' })).toBeVisible();
  await page.context().clearCookies();
  await entrarComo(page, 'cliente');
  await page.goto('/artigos');
  await expect(page.getByRole('heading', { name: 'Base de conhecimento' })).toHaveCount(0);
});
