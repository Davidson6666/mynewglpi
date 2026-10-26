import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { MSG_CONVITE_COLEGA } from '@glpi/shared';
import {
  dadosPasso10,
  emailsPasso10,
  entrarComEmail,
  entrarComTecnicoPasso10,
  semRolagemHorizontal,
} from './apoio';

// Step 10 of the customer portal: my machines, my company, my team and WhatsApp consent.
// Data comes from seed-portal.ts (one company per project name, 'celular' and 'desktop').
// The fake secrets below are seeded on FIN-01 and must never appear in any customer screen.

const SEGREDOS = [
  '555666777',
  '10.20.30.40',
  'SERIAL-SECRETO-QQ1',
  'PATRIM-SECRETO-909',
  'Ana Souza da Silva',
];
const UNIDADE_OCULTA = 'Filial Secreta';
const MAQUINA_OCULTA = 'FILIAL-01';
const MSG_NAO_ENCONTRADA = 'Máquina não encontrada';
const RE_DATA = '\\d{2}/\\d{2}/\\d{4}';

function projeto(testInfo: TestInfo): string {
  return testInfo.project.name;
}

/** Text of the page content (not the top bar), as the customer reads it. */
async function textoDaPagina(page: Page): Promise<string> {
  return page.locator('main').innerText();
}

async function semSegredos(page: Page): Promise<void> {
  const texto = await textoDaPagina(page);
  for (const segredo of [...SEGREDOS, UNIDADE_OCULTA, MAQUINA_OCULTA]) {
    expect(texto, `${page.url()} shows ${segredo}`).not.toContain(segredo);
  }
}

test('cliente comum: menu certo, sem equipe, máquinas, ficha e empresa sem dados ocultos', async ({
  page,
}, testInfo) => {
  const dados = dadosPasso10(projeto(testInfo));
  const emails = emailsPasso10(projeto(testInfo));
  await entrarComEmail(page, emails.comum);

  const menu = page.getByRole('navigation', { name: 'Portal' });
  await expect(menu.getByRole('link', { name: 'Minhas máquinas', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Minha empresa', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Minha equipe' })).toHaveCount(0);
  await semRolagemHorizontal(page);

  // The manager's screen is closed to the common user: back to the home screen.
  await page.goto('/minha-equipe');
  await expect(page).toHaveURL('/meus-chamados');

  // List: FIN-01 with "Não informado"; the hidden unit's machine is not listed at all.
  await page.goto('/minhas-maquinas');
  await expect(page.getByRole('heading', { name: 'Minhas máquinas', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: /^FIN-01/ })).toBeVisible();
  await expect(page.getByText('Não informado', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(MAQUINA_OCULTA) })).toHaveCount(0);
  await semSegredos(page);
  await semRolagemHorizontal(page);

  // Ficha: name, sector, unit, status and the ticket of this machine.
  await page.getByRole('link', { name: /^FIN-01/ }).click();
  await expect(page).toHaveURL(`/minhas-maquinas/${dados.maquinaId}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('FIN-01');
  await expect(page.getByText('Financeiro', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Chamados desta máquina' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Impressora do financeiro parada/ })).toBeVisible();
  await semSegredos(page);
  await semRolagemHorizontal(page);

  // Hidden machine: the same screen as a machine that does not exist.
  await page.goto(`/minhas-maquinas/${dados.filialMaquinaId}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(MSG_NAO_ENCONTRADA);
  const textoOculta = await textoDaPagina(page);
  await page.goto(`/minhas-maquinas/${randomUUID()}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(MSG_NAO_ENCONTRADA);
  expect(await textoDaPagina(page)).toBe(textoOculta);
  await semSegredos(page);
  await semRolagemHorizontal(page);

  // Company: no e-mail anywhere on the page, no team link, no hidden unit.
  await page.goto('/minha-empresa');
  await expect(page.getByRole('heading', { name: 'Minha empresa', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: dados.empresa })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Gerenciar equipe' })).toHaveCount(0);
  await expect(
    page.getByText('Contatos da unidade: para mudar dados da unidade, fale com a Cybertec.'),
  ).toBeVisible();
  const empresa = await textoDaPagina(page);
  expect(empresa).not.toContain('@');
  await semSegredos(page);
  await semRolagemHorizontal(page);
});

test('WhatsApp: aceitar mostra a data, retirar pede confirmação e mostra as duas datas', async ({
  page,
}, testInfo) => {
  const emails = emailsPasso10(projeto(testInfo));
  await entrarComEmail(page, emails.comum);
  await page.goto('/minha-empresa');
  const bloco = page.getByRole('region', { name: 'Avisos por WhatsApp' });
  await expect(bloco.getByText('Você ainda não aceitou.')).toBeVisible();
  await expect(bloco).toContainText('Hoje o sistema ainda não envia mensagens por WhatsApp');
  await semRolagemHorizontal(page);

  await page.getByRole('button', { name: 'Aceitar avisos por WhatsApp' }).click();
  await expect(bloco.getByText(new RegExp(`^Aceito em ${RE_DATA}$`))).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retirar o aceite', exact: true })).toBeVisible();

  // Withdrawal asks first; cancelling keeps the consent.
  await page.getByRole('button', { name: 'Retirar o aceite', exact: true }).click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toBeVisible();
  await dialogo.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialogo).toBeHidden();
  await expect(bloco.getByText(new RegExp(`^Aceito em ${RE_DATA}$`))).toBeVisible();

  await page.getByRole('button', { name: 'Retirar o aceite', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sim, retirar o aceite' }).click();
  const dataDoAceite = new RegExp(`^Aceito em ${RE_DATA} · Retirado em ${RE_DATA}$`);
  await expect(bloco.getByText(dataDoAceite)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aceitar avisos por WhatsApp' })).toBeVisible();

  // The state survives a new visit to the page.
  await page.goto('/minha-empresa');
  await expect(bloco.getByText(dataDoAceite)).toBeVisible();
  await semRolagemHorizontal(page);
});

test('gestor: vê Minha equipe, convida colega, desativa após confirmar', async ({
  page,
}, testInfo) => {
  const emails = emailsPasso10(projeto(testInfo));
  const colega = `colega-${projeto(testInfo)}@e2e.local`;
  await entrarComEmail(page, emails.gestor);

  await expect(
    page.getByRole('navigation', { name: 'Portal' }).getByRole('link', { name: 'Minha equipe' }),
  ).toBeVisible();
  await page.goto('/minha-empresa');
  await page.getByRole('link', { name: 'Gerenciar equipe' }).click();
  await expect(page).toHaveURL('/minha-equipe');
  await expect(page.getByRole('heading', { name: 'Minha equipe', level: 1 })).toBeVisible();

  // Members: e-mails are visible to the manager only.
  await expect(page.getByText(emails.comum)).toBeVisible();
  await expect(page.getByText('Ainda não entrou').first()).toBeVisible();
  await semRolagemHorizontal(page);

  // Invitation: at least one unit.
  const campoEmail = page.getByLabel('E-mail', { exact: true });
  await expect(campoEmail).toHaveAttribute('type', 'email');
  await expect(campoEmail).toHaveAttribute('autocomplete', 'off');
  await campoEmail.fill(colega);
  await page.getByRole('button', { name: 'Convidar colega' }).click();
  await expect(page.getByText('Escolha ao menos uma unidade.')).toBeVisible();

  await page.getByRole('checkbox', { name: /Matriz/ }).check();
  await page.getByRole('button', { name: 'Convidar colega' }).click();
  await expect(page.getByText(MSG_CONVITE_COLEGA)).toBeVisible();
  await expect(campoEmail).toHaveValue('');
  await expect(page.getByText(colega)).toBeVisible();
  await semRolagemHorizontal(page);

  // Deactivation: confirm first, then the person is marked "Desativado".
  const cartaoDescartavel = page.getByRole('listitem').filter({ hasText: 'Paulo Descartável' });
  await cartaoDescartavel.getByRole('button', { name: 'Desativar', exact: true }).click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toContainText('Desativar Paulo Descartável?');
  await expect(dialogo).toContainText('A pessoa perde o acesso agora.');
  await dialogo.getByRole('button', { name: 'Sim, desativar' }).click();
  await expect(dialogo).toBeHidden();
  await expect(cartaoDescartavel.getByText('Desativado', { exact: true })).toBeVisible();
  await expect(cartaoDescartavel.getByRole('button', { name: 'Desativar' })).toHaveCount(0);
  await semRolagemHorizontal(page);

  // The manager's company page shows the e-mail of the colleagues too.
  await page.goto('/minha-empresa');
  await expect(page.getByText(emails.comum)).toBeVisible();
  await semRolagemHorizontal(page);
});

test('cliente responde no chamado e a fila da equipe mostra "Cliente respondeu"', async ({
  page,
}, testInfo) => {
  const nome = projeto(testInfo);
  const dados = dadosPasso10(nome);
  const emails = emailsPasso10(nome);
  const titulo = `Cliente respondeu [${nome}]`;

  await entrarComEmail(page, emails.comum);
  await page.goto(`/meus-chamados/${dados.chamadoRespondeuId}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(titulo);
  await page.getByLabel('Escreva uma mensagem').fill('Testei de novo e o problema continua.');
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  // The text typed in the field also matches a text search (React mirrors it into the textarea),
  // so that alone proves nothing. The field empties only after the server answered, and the
  // message then shows as an item of the conversation. Only then is it safe to leave the page.
  await expect(page.getByLabel('Escreva uma mensagem')).toHaveValue('');
  await expect(
    page
      .getByRole('region', { name: 'Conversa' })
      .getByRole('listitem')
      .filter({ hasText: 'Testei de novo e o problema continua.' }),
  ).toBeVisible();

  // Team side, same browser: sign in as the technician.
  await page.context().clearCookies();
  await entrarComTecnicoPasso10(page, nome);
  await page.goto('/fila');
  // A full run keeps several servers busy: wait for the queue itself, with room, before looking at
  // the badge (one intermittent failure of this test was seen only in a full run, and it passed alone).
  await expect(page.getByRole('heading', { name: 'Fila de chamados' })).toBeVisible({
    timeout: 15_000,
  });
  const linha = page.getByRole('listitem').filter({ hasText: titulo });
  await expect(linha).toBeVisible({ timeout: 15_000 });
  await expect(linha.getByText('Cliente respondeu', { exact: true })).toBeVisible();
  await expect(linha.getByText('Aguardando cliente', { exact: true })).toBeVisible();
  await semRolagemHorizontal(page);

  await linha.getByRole('link').click();
  await expect(page).toHaveURL(`/chamados/${dados.chamadoRespondeuId}`);
  await expect(page.getByText('Cliente respondeu', { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      'O cliente respondeu e o chamado continua aguardando. O prazo só volta a correr quando alguém da equipe agir.',
    ),
  ).toBeVisible();
  await semRolagemHorizontal(page);
});
