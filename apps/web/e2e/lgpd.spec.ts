import { readFileSync } from 'node:fs';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type TestInfo,
} from '@playwright/test';
import {
  credenciais,
  dadosPasso13,
  entrarComEmail,
  entrarComo,
  semRolagemHorizontal,
} from './apoio';
import {
  ANYDESK_PASSO_13,
  IP_PASSO_13,
  NOTA_INTERNA_PASSO_13,
  SEGREDO_CHAMADO_COLEGA,
  type DadosPasso13,
} from './dados-passo-13';

// Step 13 of the customer portal: "Meus dados" (copy and deletion requests of the person), the team
// page "Solicitações LGPD", and the customer manager's "Acessos" panel. Both projects (celular and
// desktop) run the same flows on their own people (seed-portal.ts), so no test depends on what the
// other project did. The tests in this file run in order: each flow starts from the previous step.

test.describe.configure({ mode: 'serial' });

// The provisional deadline, exactly as the customer reads it (the figure comes from the API).
const PRAZO_PROVISORIO =
  'A Cybertec responde em até 15 dias corridos. Esse prazo é provisório, até a confirmação com advogado ou contador.';
const LARGURAS = [360, 390] as const;
const RE_IP = /\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/;

function dadosDoProjeto(testInfo: TestInfo): DadosPasso13 {
  return dadosPasso13(testInfo.project.name);
}

/** Text of the page content (not the top bar), as the person reads it. */
async function textoDaPagina(page: Page): Promise<string> {
  return page.locator('main').innerText();
}

/** The card of one of the person's own requests. */
function cartaoDoPedido(page: Page, tipo: string) {
  return page.getByRole('listitem').filter({ hasText: tipo });
}

/**
 * The team's card of one request. Two companies with the same person names live in the same
 * database (one per project), so the company name is part of the match.
 */
function cartaoDaEquipe(page: Page, empresa: string, nome: string) {
  return page.getByRole('listitem').filter({ hasText: empresa }).filter({ hasText: nome });
}

/** The team (store manager) in its own browser context, so the person's session stays apart. */
async function abrirEquipe(browser: Browser): Promise<{ contexto: BrowserContext; pagina: Page }> {
  const contexto = await browser.newContext({ locale: 'pt-BR' });
  const pagina = await contexto.newPage();
  await entrarComo(pagina, 'gestor');
  return { contexto, pagina };
}

/** No horizontal scroll at 360 and 390 px. Leaves the page at the last width. */
async function semRolagemEmCelulares(page: Page): Promise<void> {
  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 800 });
    await semRolagemHorizontal(page);
  }
}

test('copia: a pessoa pede, a equipe analisa e gera, e a pessoa baixa só os próprios dados', async ({
  page,
  browser,
}, testInfo) => {
  const d = dadosDoProjeto(testInfo);
  await entrarComEmail(page, d.copia.email);
  await page.goto('/meus-dados');
  await expect(page.getByRole('heading', { level: 1, name: 'Meus dados' })).toBeVisible();
  await expect(page.getByText(PRAZO_PROVISORIO)).toBeVisible();
  await expect(page.getByText('Você ainda não fez nenhum pedido.')).toBeVisible();

  await page.getByRole('button', { name: 'Pedir uma cópia dos meus dados' }).click();
  await expect(cartaoDoPedido(page, 'Cópia dos meus dados')).toContainText('Recebido');
  await expect(cartaoDoPedido(page, 'Cópia dos meus dados')).toContainText('Prazo provisório:');

  const { contexto, pagina: equipe } = await abrirEquipe(browser);
  try {
    // The bell tells the team about the new request and opens the list (not the ticket queue).
    await equipe.locator('summary[aria-label^="Notificações"]').click();
    const aviso = equipe.getByRole('link', { name: 'Nova solicitação de dados (LGPD)' }).first();
    await expect(aviso).toHaveAttribute('href', '/lgpd');
    await aviso.click();
    await expect(equipe).toHaveURL(/\/lgpd$/);
    await expect(
      equipe.getByRole('heading', { level: 1, name: 'Solicitações LGPD' }),
    ).toBeVisible();

    const cartao = cartaoDaEquipe(equipe, d.empresa, d.copia.nome);
    await expect(cartao).toContainText('Recebido');
    await cartao.getByRole('button', { name: 'Começar análise' }).click();
    await expect(cartao).toContainText('Em análise');
    await cartao.getByRole('button', { name: 'Gerar cópia dos dados' }).click();
    const dialogo = equipe.getByRole('dialog', { name: 'Gerar a cópia dos dados?' });
    await expect(dialogo).toContainText('ficará disponível para ela por 7 dias.');
    await dialogo.getByRole('button', { name: 'Sim, gerar a cópia' }).click();
    await expect(cartao).toContainText('Concluído');
    await semRolagemEmCelulares(equipe);
  } finally {
    await contexto.close();
  }

  await page.goto('/meus-dados');
  const pedido = cartaoDoPedido(page, 'Cópia dos meus dados');
  await expect(pedido).toContainText('Concluído');
  await expect(pedido).toContainText('Disponível até');
  const baixar = pedido.getByRole('link', { name: 'Baixar minha cópia' });
  await expect(baixar).toHaveAttribute('href', /\/api\/portal\/lgpd\/[0-9a-f-]+\/copia$/);

  const [arquivo] = await Promise.all([page.waitForEvent('download'), baixar.click()]);
  expect(arquivo.suggestedFilename()).toMatch(/^meus-dados-\d{4}-\d{2}-\d{2}\.json$/);
  const texto = readFileSync(await arquivo.path(), 'utf8');
  const copia = JSON.parse(texto) as { titular?: { nome?: string } };
  expect(copia.titular?.nome).toBe(d.copia.nome);
  // Her own ticket is in the copy; nothing of the colleague, the team, the machine or the network.
  expect(texto).toContain(d.tituloChamadoCopia);
  expect(texto).not.toContain(SEGREDO_CHAMADO_COLEGA);
  expect(texto).not.toContain(d.colega.nome);
  expect(texto).not.toContain(d.colega.email);
  expect(texto).not.toContain(NOTA_INTERNA_PASSO_13);
  expect(texto).not.toMatch(RE_IP);
  expect(texto).not.toContain(IP_PASSO_13);
  expect(texto.toLowerCase()).not.toContain('anydesk');
  expect(texto).not.toContain(ANYDESK_PASSO_13);

  await semRolagemEmCelulares(page);
});

test('recusa: a pessoa pede a exclusão, a equipe recusa com motivo e a pessoa pode pedir de novo', async ({
  page,
  browser,
}, testInfo) => {
  const d = dadosDoProjeto(testInfo);
  await entrarComEmail(page, d.recusa.email);
  await page.goto('/meus-dados');
  await expect(page.getByRole('heading', { level: 1, name: 'Meus dados' })).toBeVisible();

  // The confirmation comes first, and "Cancelar" asks for nothing.
  await page.getByRole('button', { name: 'Pedir a exclusão dos meus dados' }).click();
  const confirmacao = page.getByRole('dialog', { name: 'Pedir a exclusão dos meus dados?' });
  await expect(confirmacao).toContainText('A equipe vai analisar o pedido.');
  await expect(confirmacao).toContainText('Os chamados são mantidos pela loja');
  await confirmacao.getByRole('button', { name: 'Cancelar' }).click();
  await expect(confirmacao).toBeHidden();
  await expect(page.getByText('Você ainda não fez nenhum pedido.')).toBeVisible();

  await page.getByRole('button', { name: 'Pedir a exclusão dos meus dados' }).click();
  await page.getByRole('button', { name: 'Sim, pedir a exclusão' }).click();
  await expect(cartaoDoPedido(page, 'Exclusão dos meus dados')).toContainText('Recebido');

  const { contexto, pagina: equipe } = await abrirEquipe(browser);
  try {
    await equipe.goto('/lgpd');
    const cartao = cartaoDaEquipe(equipe, d.empresa, d.recusa.nome);
    await expect(cartao).toContainText('Recebido');
    await cartao.getByRole('button', { name: 'Recusar…' }).click();

    const dialogo = equipe.getByRole('dialog', { name: 'Recusar o pedido?' });
    await dialogo.getByLabel('Motivo da recusa (a pessoa vai ler)').fill('Curto');
    await dialogo.getByRole('button', { name: 'Recusar pedido' }).click();
    await expect(
      dialogo.getByText('Explique o motivo da recusa, com pelo menos 10 letras.'),
    ).toBeVisible();
    await expect(dialogo).toBeVisible();

    await dialogo
      .getByLabel('Motivo da recusa (a pessoa vai ler)')
      .fill('A lei exige guardar este registro fiscal.');
    await dialogo.getByRole('button', { name: 'Recusar pedido' }).click();
    await expect(dialogo).toBeHidden();
    await expect(cartao).toContainText('Recusado');
    await expect(cartao).toContainText(
      'Motivo da recusa: A lei exige guardar este registro fiscal.',
    );
  } finally {
    await contexto.close();
  }

  // The person sees the refusal and the reason, and can ask again.
  await page.goto('/meus-dados');
  const recusado = cartaoDoPedido(page, 'Exclusão dos meus dados').filter({ hasText: 'Recusado' });
  await expect(recusado).toContainText('Motivo: A lei exige guardar este registro fiscal.');
  await expect(recusado).toContainText('Encerrado em');
  const pedirDeNovo = page.getByRole('button', { name: 'Pedir a exclusão dos meus dados' });
  await expect(pedirDeNovo).toBeEnabled();
  await pedirDeNovo.click();
  await page.getByRole('button', { name: 'Sim, pedir a exclusão' }).click();
  await expect(
    cartaoDoPedido(page, 'Exclusão dos meus dados').filter({ hasText: 'Recebido' }),
  ).toHaveCount(1);
});

test('exclusão: a equipe executa só com a confirmação, a conta é desativada e o gestor vê "Desativado"', async ({
  page,
  browser,
}, testInfo) => {
  const d = dadosDoProjeto(testInfo);
  await entrarComEmail(page, d.exclusao.email);
  await page.goto('/meus-dados');
  await page.getByRole('button', { name: 'Pedir a exclusão dos meus dados' }).click();
  await page.getByRole('button', { name: 'Sim, pedir a exclusão' }).click();
  await expect(cartaoDoPedido(page, 'Exclusão dos meus dados')).toContainText('Recebido');

  const { contexto, pagina: equipe } = await abrirEquipe(browser);
  try {
    await equipe.goto('/lgpd');
    const cartao = cartaoDaEquipe(equipe, d.empresa, d.exclusao.nome);
    await cartao.getByRole('button', { name: 'Começar análise' }).click();
    await expect(cartao).toContainText('Em análise');
    await cartao.getByRole('button', { name: 'Executar exclusão…' }).click();

    const dialogo = equipe.getByRole('dialog', { name: 'Executar a exclusão?' });
    await expect(dialogo).toContainText(
      'A conta será desativada agora e a pessoa será avisada por e-mail.',
    );
    await expect(dialogo).toContainText('Nome, e-mail e senha da conta serão anonimizados.');
    await expect(dialogo).toContainText(
      'Os prazos de retenção ainda dependem de confirmação jurídica.',
    );
    const executar = dialogo.getByRole('button', { name: 'Executar exclusão', exact: true });
    await expect(executar).toBeDisabled();
    await dialogo
      .getByRole('checkbox', { name: 'Revisei este pedido e confirmo a exclusão' })
      .check();
    await expect(executar).toBeEnabled();
    await executar.click();
    // The name is anonymized by the deletion: the card is found by its company and the new name.
    await expect(cartaoDaEquipe(equipe, d.empresa, 'Usuário removido')).toContainText('Concluído');
  } finally {
    await contexto.close();
  }

  // The session ended with the deactivation: the next page load asks to log in again.
  await page.goto('/meus-dados');
  await expect(page).toHaveURL(/\/entrar/);
  await page.getByLabel('E-mail').fill(d.exclusao.email);
  await page.getByLabel('Senha', { exact: true }).fill(credenciais().senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByText('E-mail ou senha incorretos.')).toBeVisible();
  await expect(page).toHaveURL(/\/entrar/);

  // The customer manager sees the person as deactivated, under the anonymized name.
  const gestor = await browser.newContext({ locale: 'pt-BR' });
  try {
    const paginaGestor = await gestor.newPage();
    await entrarComEmail(paginaGestor, d.gestor.email);
    await paginaGestor.goto('/minha-equipe');
    const removido = paginaGestor.getByRole('listitem').filter({ hasText: 'Usuário removido' });
    await expect(removido).toContainText('Desativado');
  } finally {
    await gestor.close();
  }
});

test('pedidos de outras pessoas não aparecem: colega e gestor do cliente veem a lista vazia', async ({
  browser,
}, testInfo) => {
  const d = dadosDoProjeto(testInfo);
  for (const pessoa of [d.colega, d.gestor]) {
    const contexto = await browser.newContext({ locale: 'pt-BR' });
    try {
      const page = await contexto.newPage();
      await entrarComEmail(page, pessoa.email);
      await page.goto('/meus-dados');
      await expect(page.getByRole('heading', { level: 1, name: 'Meus dados' })).toBeVisible();
      await expect(page.getByText('Você ainda não fez nenhum pedido.')).toBeVisible();
      const texto = await textoDaPagina(page);
      for (const outra of [d.copia, d.exclusao, d.recusa]) {
        expect(texto, `${pessoa.nome} sees ${outra.nome}`).not.toContain(outra.nome);
      }
    } finally {
      await contexto.close();
    }
  }
});

test('sem permissão: a técnica não vê "Solicitações LGPD" e a colega não vê "Acessos"', async ({
  browser,
}, testInfo) => {
  const d = dadosDoProjeto(testInfo);

  const tecnica = await browser.newContext({ locale: 'pt-BR' });
  try {
    const page = await tecnica.newPage();
    await entrarComo(page, 'tecnico');
    await expect(page.getByRole('link', { name: 'Solicitações LGPD' })).toHaveCount(0);
    await page.goto('/lgpd');
    await expect(page).not.toHaveURL(/\/lgpd$/);
    await expect(page.getByRole('heading', { name: 'Solicitações LGPD' })).toHaveCount(0);
  } finally {
    await tecnica.close();
  }

  const colega = await browser.newContext({ locale: 'pt-BR' });
  try {
    const page = await colega.newPage();
    await entrarComEmail(page, d.colega.email);
    await expect(page.getByRole('link', { name: 'Meus dados' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Acessos' })).toHaveCount(0);
    await page.goto('/acessos');
    await expect(page).not.toHaveURL(/\/acessos$/);
    await expect(page.getByRole('heading', { name: 'Acessos' })).toHaveCount(0);
  } finally {
    await colega.close();
  }

  // The positive control: the team manager does see the link.
  const equipe = await abrirEquipe(browser);
  try {
    await expect(equipe.pagina.getByRole('link', { name: 'Solicitações LGPD' })).toBeVisible();
  } finally {
    await equipe.contexto.close();
  }
});

test('acessos: o gestor vê o que a equipe da empresa fez, sem IP e sem nada de fora', async ({
  page,
}, testInfo) => {
  const d = dadosDoProjeto(testInfo);
  await entrarComEmail(page, d.gestor.email);
  await expect(page.getByRole('link', { name: 'Acessos' })).toBeVisible();
  await page.getByRole('link', { name: 'Acessos' }).click();
  await expect(page).toHaveURL(/\/acessos$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Acessos' })).toBeVisible();

  const lista = page.getByRole('list', { name: 'Atividades recentes' });
  // The sentences of the seeded kinds, with the names of the people and the times.
  await expect(lista.getByText('Entrou no sistema').first()).toBeVisible();
  await expect(lista.getByText('Abriu um chamado').first()).toBeVisible();
  await expect(lista.getByText('Baixou um anexo').first()).toBeVisible();
  await expect(lista.getByText(d.copia.nome).first()).toBeVisible();
  await expect(lista.getByText(d.colega.nome).first()).toBeVisible();
  await expect(page.locator('time').first()).toHaveText(/\d{2}\/\d{2}\/\d{4}.*\d{2}:\d{2}/);

  const texto = await textoDaPagina(page);
  expect(texto).not.toMatch(RE_IP);
  expect(texto).not.toContain(IP_PASSO_13);
  // The team's own actions and requests are not in this panel.
  expect(texto).not.toContain('Desativou');
  expect(texto.toLowerCase()).not.toContain('solicita');
  // Nothing of another company.
  expect(texto).not.toContain(d.outra.nome);
  expect(texto).not.toContain(d.outraEmpresa);

  await semRolagemEmCelulares(page);
});
