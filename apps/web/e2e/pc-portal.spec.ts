// The portal of a COMPUTER (docs/acesso-pelo-pc.md), end to end in a real browser, desktop and phone: the agent's link opens the portal of
// the machine with nothing typed, the person picks a name and opens a ticket, sees the tickets of THIS computer (and not the neighbour's),
// and confirms when the technician says it is solved. The agent is a plain HTTP client, like the Go one.
import { expect, test, type APIRequestContext } from '@playwright/test';
import { dadosPc, entrarComo, semRolagemHorizontal } from './apoio';

const IMPRESSAO = 'c'.repeat(64);

/** The agent of the machine: enrolls with a code the team made, and asks for the link of the portal. */
async function agenteDoPc(
  page: import('@playwright/test').Page,
  request: APIRequestContext,
  maquinaId: string,
) {
  const origem = new URL(page.url()).origin;
  const gerar = await page.request.post(`/api/maquinas/${maquinaId}/agente/codigo`, {
    data: {},
    headers: { origin: origem },
  });
  expect(gerar.status()).toBe(201);
  const { codigo } = (await gerar.json()) as { codigo: string };
  const registro = await request.post('/api/agente/registrar', {
    data: { codigo, impressao: IMPRESSAO, versao: '0.14.0' },
  });
  expect(registro.status()).toBe(201);
  const { token } = (await registro.json()) as { token: string };
  const headers = { authorization: `Bearer ${token}`, 'x-agente-impressao': IMPRESSAO };
  return {
    async link(): Promise<string> {
      const r = await request.post('/api/agente/link-pc', { headers, data: {} });
      expect(r.status()).toBe(200);
      const { url } = (await r.json()) as { url: string };
      const u = new URL(url);
      return `${u.pathname}${u.hash}`;
    },
  };
}

test('o atalho abre o portal do computador sem digitar nada: abrir chamado, ver os do computador e confirmar a solução', async ({
  page,
  request,
  browser,
}, info) => {
  const d = dadosPc(info.project.name);

  // The team makes the code, the agent enrolls and asks for the link (what the shortcut does, in the real product).
  await entrarComo(page, 'admin');
  await page.goto('/');
  const agente = await agenteDoPc(page, request, d.maquinaId);
  const caminho = await agente.link();
  await page.context().clearCookies();

  // The shortcut opens the link: no login, no password; the person lands on "Abrir chamado" of THIS computer.
  await page.goto(caminho);
  await expect(page).toHaveURL(/\/pc\/novo$/);
  await expect(page.getByRole('heading', { name: 'Abrir chamado', level: 1 })).toBeVisible();
  await expect(page.getByText(d.maquinaNome, { exact: true })).toBeVisible();
  await semRolagemHorizontal(page);

  // A second click on the shortcut, in the same browser, opens it again (the link still lives) with nothing to wait for.
  await page.goto(caminho);
  await expect(page).toHaveURL(/\/pc\/novo$/);

  // Another browser (a copy of the file taken elsewhere) is told that the link was used.
  const outra = await browser.newPage();
  await outra.goto(caminho);
  await expect(outra.getByText('Este link venceu ou já foi usado')).toBeVisible();
  await outra.close();

  // The names listed for this computer, and "outra pessoa".
  const quem = page.getByLabel('Quem está abrindo o chamado?');
  await expect(quem.locator('option')).toHaveText([
    'Escolha o seu nome',
    'João Lima',
    'Maria Souza (Recepção)',
    'Outra pessoa',
  ]);
  const titulo = `Impressora parada ${info.project.name}`;
  await quem.selectOption({ label: 'Maria Souza (Recepção)' });
  await page.getByLabel('Título (poucas palavras)').fill(titulo);
  await page
    .getByLabel('O que está acontecendo?')
    .fill('A impressora da recepção não imprime desde hoje cedo.');
  await page.getByLabel('Telefone ou ramal para retorno (opcional)').fill('ramal 21');
  await page.getByRole('button', { name: 'Abrir chamado' }).click();
  await expect(page.getByRole('heading', { name: 'Chamado aberto' })).toBeVisible();
  await expect(page.getByText('a equipe já foi avisada')).toBeVisible();
  await semRolagemHorizontal(page);

  // The tickets of THIS computer: its own (opens in full) and the team's (only a line); the neighbour's never.
  await page.getByRole('link', { name: 'Ver os chamados deste computador' }).click();
  await expect(
    page.getByRole('heading', { name: 'Chamados deste computador', level: 1 }),
  ).toBeVisible();
  const lista = page.getByRole('list').filter({ hasText: titulo });
  await expect(lista.getByRole('link', { name: new RegExp(titulo) })).toBeVisible();
  await expect(lista).toContainText(d.tituloDaEquipe);
  await expect(lista).toContainText('Aberto por outra pessoa ou pela equipe');
  await expect(lista.getByRole('link', { name: new RegExp(d.tituloDaEquipe) })).toHaveCount(0);
  const corpo = page.locator('body');
  await expect(corpo).not.toContainText(d.tituloDaVizinha);
  await expect(corpo).not.toContainText(d.vizinhaNome);
  await expect(corpo).not.toContainText(d.descricaoSecreta);
  await semRolagemHorizontal(page);

  // The ticket in full shows who asked as told by the person (not proven), and no other computer.
  await lista.getByRole('link', { name: new RegExp(titulo) }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(titulo);
  await expect(page.getByRole('link', { name: 'Voltar' })).toHaveAttribute('href', '/pc/chamados');
  const hrefDoChamado = new URL(page.url()).pathname;
  const chamadoId = hrefDoChamado.split('/').pop()!;

  // The technician (another browser) says it is solved: the first thing on the computer's page asks if it is.
  const equipe = await browser.newContext();
  const paginaEquipe = await equipe.newPage();
  await entrarComo(paginaEquipe, 'admin');
  const origem = new URL(paginaEquipe.url()).origin;
  const resolver = await paginaEquipe.request.post(`/api/chamados/${chamadoId}/resolver`, {
    data: { resumo: 'Trocamos o cabo da impressora.' },
    headers: { origin: origem },
  });
  expect(resolver.status()).toBe(204);
  await equipe.close();

  await page.goto('/pc/chamados');
  const confirmar = page.getByRole('region', { name: /^Confirmar o chamado/ });
  await expect(confirmar).toContainText(`A equipe disse que resolveu: ${titulo}`);
  await expect(confirmar.getByRole('link', { name: 'O problema continua' })).toBeVisible();
  await semRolagemHorizontal(page);
  await confirmar.getByRole('button', { name: 'Sim, está funcionando' }).click();
  await expect(page.getByRole('region', { name: /^Confirmar o chamado/ })).toHaveCount(0);
  await expect(lista).toContainText('Fechado');
});

test('sem o atalho (sem sessão do computador) a página pede para abrir pelo atalho e um endereço sem código avisa em português', async ({
  page,
}) => {
  await page.goto('/pc/chamados');
  await expect(page.getByRole('heading', { name: 'Abra pelo atalho' })).toBeVisible();
  await expect(page.getByLabel('Senha')).toHaveCount(0);
  await semRolagemHorizontal(page);
  // A link that is not a link says so in plain words.
  await page.goto('/pc');
  await expect(page.getByText('O atalho ainda está sendo preparado')).toBeVisible();
});
