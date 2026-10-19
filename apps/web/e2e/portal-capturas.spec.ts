import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import {
  chamadosPasso9,
  credenciais,
  dadosPasso13,
  dadosPasso10,
  dadosPasso11,
  emailPasso9,
  emailsPasso10,
  entrarComEmail,
  entrarComo,
  entrarComTecnicoPasso10,
  semRolagemHorizontal,
} from './apoio';

// Screenshots for criterion 24 of docs/etapa-4.md (360 px and 390 px, no horizontal scroll).
// Only on demand, so normal runs stay fast and do not rewrite files:
//   CAPTURAS=1 pnpm --filter @glpi/web exec playwright test portal-capturas --project=desktop
// The data is the fictitious e2e seed (e2e/seed-portal.ts). Each capture waits for real content.
test.skip(!process.env.CAPTURAS, 'run with CAPTURAS=1');

const PASTA = fileURLToPath(new URL('../../../docs/capturas/etapa-4-passo-7/', import.meta.url));
const PASTA_PASSO_8 = fileURLToPath(
  new URL('../../../docs/capturas/etapa-4-passo-8/', import.meta.url),
);
const PASTA_PASSO_9 = fileURLToPath(
  new URL('../../../docs/capturas/etapa-4-passo-9/', import.meta.url),
);
const PASTA_PASSO_10 = fileURLToPath(
  new URL('../../../docs/capturas/etapa-4-passo-10/', import.meta.url),
);
const PASTA_PASSO_11 = fileURLToPath(
  new URL('../../../docs/capturas/etapa-4-passo-11/', import.meta.url),
);
const LARGURAS = [360, 390] as const;

test('portal screens at 360 and 390 px', async ({ page }) => {
  mkdirSync(PASTA, { recursive: true });
  await entrarComo(page, 'cliente');

  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 800 });
    const tirar = async (nome: string) => {
      await semRolagemHorizontal(page);
      await page.screenshot({ path: `${PASTA}${nome}-${largura}.png`, fullPage: true });
    };

    await page.goto('/meus-chamados');
    await expect(page.getByRole('heading', { name: 'Meus chamados', level: 1 })).toBeVisible();
    await expect(page.getByText('Precisa da sua ação').first()).toBeVisible();
    await tirar('1-inicio');

    await page.goto('/meus-chamados/todos');
    await page.getByRole('checkbox', { name: 'Mostrar encerrados' }).click();
    await expect(page.getByRole('link', { name: /Encerrado/ }).first()).toBeVisible();
    await tirar('2-lista');

    for (const [nome, texto] of [
      ['3-detalhe-com-tecnico-e-conversa', /Impressora da recepção/],
      ['4-detalhe-resolvido', /Resolvido\. Confirme/],
    ] as const) {
      await page.goto('/meus-chamados/todos');
      await page.getByRole('link', { name: texto }).first().click();
      await expect(page.getByText('Situação', { exact: true })).toBeVisible();
      await tirar(nome);
    }
  }
});

test('step 8 screens at 360 and 390 px', async ({ page }) => {
  mkdirSync(PASTA_PASSO_8, { recursive: true });
  await entrarComo(page, 'cliente');

  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 800 });
    const tirar = async (nome: string) => {
      await semRolagemHorizontal(page);
      await page.screenshot({ path: `${PASTA_PASSO_8}${nome}-${largura}.png`, fullPage: true });
    };

    await page.goto('/meus-chamados');
    await expect(page.getByRole('heading', { name: 'Meus chamados', level: 1 })).toBeVisible();
    await expect(page.getByText('Precisa da sua ação').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Abrir chamado' })).toBeVisible();
    await tirar('1-inicio-botao-fixo');

    await page.goto('/meus-chamados/novo');
    await expect(page.getByRole('heading', { name: 'Abrir chamado', level: 1 })).toBeVisible();
    await expect(page.getByLabel('Máquina (opcional)')).not.toHaveValue('');
    await tirar('2-formulario-vazio');

    await page.getByRole('radio', { name: /Alto/ }).check();
    await page.getByLabel('Título curto').fill('Sem internet no financeiro');
    await page
      .getByLabel('Descrição')
      .fill('Desde a manhã a rede do financeiro não conecta. Já reiniciei o roteador.');
    await expect(page.getByText('Rascunho salvo neste aparelho')).toBeVisible();
    await tirar('3-formulario-preenchido');

    await page.getByRole('button', { name: 'Enviar chamado' }).click();
    await expect(
      page.getByRole('heading', { name: 'Recebemos o seu chamado', level: 1 }),
    ).toBeVisible();
    await expect(page.getByText('Primeiro atendimento em até 4 horas')).toBeVisible();
    await tirar('4-confirmacao');

    await page.goto('/meus-chamados/busca?q=Impressora');
    await expect(
      page.getByRole('heading', { name: 'Resultados da busca', level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /Impressora da recepção/ })).toBeVisible();
    await tirar('5-busca');
  }
});

test('step 9 screens at 360 and 390 px', async ({ page }) => {
  mkdirSync(PASTA_PASSO_9, { recursive: true });
  // Desktop tickets of the step 9 customer (seed-portal.ts). Each capture waits for real content.
  const ids = chamadosPasso9('desktop');
  await entrarComEmail(page, emailPasso9());

  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 800 });
    const tirar = async (nome: string, inteira = true) => {
      await semRolagemHorizontal(page);
      await page.screenshot({
        path: `${PASTA_PASSO_9}${nome}-${largura}.png`,
        fullPage: inteira,
      });
    };

    // Em atendimento, with the comment form.
    await page.goto(`/meus-chamados/${ids.comentar}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Comentários');
    await expect(page.getByLabel('Escreva uma mensagem')).toBeVisible();
    await tirar('1-em-atendimento-com-conversa');

    // Resolved: buttons and the days-left sentence.
    await page.goto(`/meus-chamados/${ids.prazo}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Prazo');
    await expect(page.getByRole('button', { name: 'Confirmar', exact: true })).toBeVisible();
    await expect(page.getByText(/dias? úteis? para confirmar|menos de 1 dia útil/)).toBeVisible();
    await tirar('2-resolvido-botoes-e-prazo');

    // The "O problema continua" dialog (viewport only).
    await page.getByRole('button', { name: 'O problema continua' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await tirar('3-dialogo-o-problema-continua', false);
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    // Closed more than 7 days ago: the new-ticket explanation is in the dialog, not captured here.
    await page.goto(`/meus-chamados/${ids.fechadoAntigo}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Reabrir fechado antigo');
    await expect(page.getByText('Encerrado', { exact: true }).first()).toBeVisible();
    await tirar('4-encerrado-ha-mais-de-7-dias');
  }
});

test('step 10 screens at 360 and 390 px', async ({ page }) => {
  mkdirSync(PASTA_PASSO_10, { recursive: true });
  // Desktop data of the step 10 company (seed-portal.ts). The common user sees the machines, the
  // machine page and the company page; the manager sees the team page.
  const dados = dadosPasso10('desktop');
  const emails = emailsPasso10('desktop');
  await entrarComEmail(page, emails.comum);

  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 800 });
    const tirar = async (nome: string) => {
      await semRolagemHorizontal(page);
      await page.screenshot({ path: `${PASTA_PASSO_10}${nome}-${largura}.png`, fullPage: true });
    };

    await page.goto('/minhas-maquinas');
    await expect(page.getByRole('link', { name: /FIN-01/ })).toBeVisible();
    await tirar('minhas-maquinas');

    await page.goto(`/minhas-maquinas/${dados.maquinaId}`);
    await expect(page.getByRole('heading', { name: 'Chamados desta máquina' })).toBeVisible();
    await tirar('ficha-da-maquina');

    await page.goto('/minha-empresa');
    await expect(page.getByRole('region', { name: 'Avisos por WhatsApp' })).toBeVisible();
    await tirar('minha-empresa');
  }

  await page.context().clearCookies();
  await entrarComEmail(page, emails.gestor);
  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 800 });
    await page.goto('/minha-equipe');
    await expect(page.getByRole('heading', { name: 'Minha equipe', level: 1 })).toBeVisible();
    await semRolagemHorizontal(page);
    await page.screenshot({ path: `${PASTA_PASSO_10}minha-equipe-${largura}.png`, fullPage: true });
  }
});

test('step 11 screens at 360 and 390 px', async ({ page }) => {
  mkdirSync(PASTA_PASSO_11, { recursive: true });
  // Desktop data of company A (seed-portal.ts): three unread notices, no notice is read here.
  const dados = dadosPasso11('desktop');
  await entrarComEmail(page, dados.emailA);

  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 800 });
    await page.goto('/meus-chamados');
    const sino = page.getByRole('button', { name: 'Avisos, 3 não lidos' });
    await expect(sino).toBeVisible();
    await sino.click();
    const painel = page.getByRole('region', { name: 'Avisos', exact: true });
    await expect(painel.getByText('Novo', { exact: true })).toHaveCount(3);
    await semRolagemHorizontal(page);
    await page.screenshot({ path: `${PASTA_PASSO_11}sino-aberto-${largura}.png` });

    await page.goto('/minha-empresa');
    const bloco = page.getByRole('region', { name: 'Avisos por e-mail' });
    await expect(
      bloco.getByRole('checkbox', { name: 'Quando a equipe responder o meu chamado' }),
    ).toBeVisible();
    await bloco.scrollIntoViewIfNeeded();
    await semRolagemHorizontal(page);
    await bloco.screenshot({ path: `${PASTA_PASSO_11}avisos-por-email-${largura}.png` });
  }
});

test('step 10 team queue at 1280 px', async ({ page }) => {
  mkdirSync(PASTA_PASSO_10, { recursive: true });
  const dados = dadosPasso10('desktop');
  const emails = emailsPasso10('desktop');
  const titulo = 'Cliente respondeu [desktop]';
  await page.setViewportSize({ width: 1280, height: 800 });

  // The customer answers first, so the badge is there to capture.
  await entrarComEmail(page, emails.comum);
  await page.goto(`/meus-chamados/${dados.chamadoRespondeuId}`);
  await page.getByLabel('Escreva uma mensagem').fill('Mensagem de captura do passo 10.');
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  // The field empties only after the server answered (the typed text alone also matches a text search).
  await expect(page.getByLabel('Escreva uma mensagem')).toHaveValue('');
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Mensagem de captura do passo 10.' }),
  ).toBeVisible();

  await page.context().clearCookies();
  await entrarComTecnicoPasso10(page, 'desktop');
  await page.goto('/fila');
  const linha = page.getByRole('listitem').filter({ hasText: titulo });
  await expect(linha.getByText('Cliente respondeu', { exact: true })).toBeVisible();
  await page.screenshot({
    path: `${PASTA_PASSO_10}fila-cliente-respondeu-1280.png`,
    fullPage: true,
  });
});

const PASTA_PASSO_12 = fileURLToPath(
  new URL('../../../docs/capturas/etapa-4-passo-12/', import.meta.url),
);

// Step 12: the public emergency page (no login) and the install banner over the portal home.
// Only the step 12 captures run with `-g "step 12"`, so the older PNGs are not rewritten.
test('step 12 screens at 360 and 390 px', async ({ page }) => {
  mkdirSync(PASTA_PASSO_12, { recursive: true });
  const c = credenciais();

  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 800 });
    await page.goto('/emergencia');
    await expect(page.getByRole('link', { name: 'Chamar no WhatsApp' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Segunda-feira:' })).toBeVisible();
    await semRolagemHorizontal(page);
    await page.screenshot({
      path: `${PASTA_PASSO_12}pagina-de-emergencia-${largura}.png`,
      fullPage: true,
    });
  }

  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 800 });
    // The offer comes on the login screen (the listener is ready), then the person logs in.
    await page.goto('/entrar');
    await expect(page.getByLabel('E-mail')).toBeVisible();
    await page.evaluate(() =>
      window.dispatchEvent(
        Object.assign(new Event('beforeinstallprompt'), {
          prompt: async () => {},
          userChoice: Promise.resolve({ outcome: 'dismissed' }),
        }),
      ),
    );
    await page.getByLabel('E-mail').fill(c.usuarios.cliente.email);
    await page.getByLabel('Senha', { exact: true }).fill(c.senha);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.getByRole('heading', { name: 'Meus chamados', level: 1 })).toBeVisible();
    await expect(page.getByText('Precisa da sua ação').first()).toBeVisible();
    await expect(page.getByText('Instale o portal no seu aparelho')).toBeVisible();
    await semRolagemHorizontal(page);
    // The viewport only: the fixed bar and the banner stay where a phone user sees them.
    await page.screenshot({ path: `${PASTA_PASSO_12}banner-de-instalacao-${largura}.png` });
  }
});

const PASTA_PASSO_13 = fileURLToPath(
  new URL('../../../docs/capturas/etapa-4-passo-13/', import.meta.url),
);

// Step 13: "Meus dados" with one concluded copy (download button) and one request in progress, and
// the customer manager's "Acessos" panel. The state is made through the screens, like a customer
// and the team would make it, so the capture does not depend on the other specs.
test('step 13 screens at 360 and 390 px', async ({ page, browser }, testInfo) => {
  mkdirSync(PASTA_PASSO_13, { recursive: true });
  const projeto = testInfo.project.name;
  const dados = dadosPasso13(projeto);

  await page.setViewportSize({ width: 390, height: 800 });
  await entrarComEmail(page, dados.copia.email);
  await page.goto('/meus-dados');
  await page.getByRole('button', { name: 'Pedir uma cópia dos meus dados' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Recebido' })).toBeVisible();

  // The team generates the copy (its own context: the person's session stays as it is).
  const contexto = await browser.newContext({ locale: 'pt-BR' });
  try {
    const equipe = await contexto.newPage();
    await entrarComo(equipe, 'gestor');
    await equipe.goto('/lgpd');
    const cartao = equipe
      .getByRole('listitem')
      .filter({ hasText: dados.empresa })
      .filter({ hasText: dados.copia.nome });
    await cartao.getByRole('button', { name: 'Começar análise' }).click();
    await cartao.getByRole('button', { name: 'Gerar cópia dos dados' }).click();
    await equipe
      .getByRole('dialog', { name: 'Gerar a cópia dos dados?' })
      .getByRole('button', { name: 'Sim, gerar a cópia' })
      .click();
    await expect(cartao).toContainText('Concluído');
  } finally {
    await contexto.close();
  }

  // A request in progress: the exclusion, not yet answered.
  await page.goto('/meus-dados');
  await page.getByRole('button', { name: 'Pedir a exclusão dos meus dados' }).click();
  await page.getByRole('button', { name: 'Sim, pedir a exclusão' }).click();
  await expect(page.getByRole('link', { name: 'Baixar minha cópia' })).toBeVisible();

  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 800 });
    await page.goto('/meus-dados');
    await expect(page.getByRole('link', { name: 'Baixar minha cópia' })).toBeVisible();
    await expect(
      page.getByRole('listitem').filter({ hasText: 'Exclusão dos meus dados' }),
    ).toBeVisible();
    await semRolagemHorizontal(page);
    await page.screenshot({
      path: `${PASTA_PASSO_13}pedido-de-lgpd-${largura}.png`,
      fullPage: true,
    });
  }

  // The customer manager's panel (the person's session ends first).
  await page.context().clearCookies();
  await entrarComEmail(page, dados.gestor.email);
  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 800 });
    await page.goto('/acessos');
    await expect(page.getByRole('heading', { name: 'Acessos', level: 1 })).toBeVisible();
    await expect(page.getByText('Abriu um chamado').first()).toBeVisible();
    await semRolagemHorizontal(page);
    await page.screenshot({
      path: `${PASTA_PASSO_13}painel-acessos-${largura}.png`,
      fullPage: true,
    });
  }
});
