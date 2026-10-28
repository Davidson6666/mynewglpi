// The team panel of the portal of a computer, in a real browser (desktop and phone): the machine record shows whether it is on and when it
// was last used; switching it off sends the person out of the portal at once and the agent gets no link; switching it on brings it back.
import { expect, test } from '@playwright/test';
import { dadosPc, entrarComo, semRolagemHorizontal } from './apoio';
import { agenteDoPc } from './pc-apoio';

test('a equipe liga e desliga o portal de um computador pela ficha da máquina', async ({
  page,
  request,
  browser,
}, info) => {
  const d = dadosPc(info.project.name);
  await entrarComo(page, 'admin');
  await page.goto(`/maquinas/${d.maquinaPainelId}`);
  const bloco = page.getByRole('region', { name: 'Portal do computador', exact: true });
  await expect(bloco).toContainText('Ligado');
  await expect(bloco).toContainText('Nunca foi aberto');
  await expect(bloco).toContainText('não tem o agente instalado');
  await semRolagemHorizontal(page);

  // The agent enrolls; the person opens the shortcut in another browser.
  const agente = await agenteDoPc(page, request, d.maquinaPainelId);
  const pessoa = await browser.newContext();
  const paginaPc = await pessoa.newPage();
  await paginaPc.goto(await agente.link());
  await expect(paginaPc).toHaveURL(/\/pc\/novo$/);

  await page.reload();
  await expect(bloco).not.toContainText('Nunca foi aberto');
  await expect(bloco).not.toContainText('não tem o agente instalado');
  await expect(bloco).toContainText('Chamados abertos por ele');

  // Switching off asks first, and then the person is out and the agent gets "switched off by the team".
  await bloco.getByRole('button', { name: 'Desligar o acesso deste computador' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Desligar o acesso deste computador?' });
  await expect(dialogo).toContainText('sai na hora');
  await semRolagemHorizontal(page);
  await dialogo.getByRole('button', { name: 'Desligar o acesso', exact: true }).click();
  await expect(bloco).toContainText('Desligado pela equipe');
  await expect(
    bloco.getByRole('button', { name: 'Religar o acesso deste computador' }),
  ).toBeVisible();

  await paginaPc.reload();
  await expect(paginaPc.getByRole('heading', { name: 'Abra pelo atalho' })).toBeVisible();
  const recusado = await agente.pedirLink();
  expect(recusado.status).toBe(409);
  expect(recusado.mensagem).toContain('desligado pela equipe');

  // Switching on brings it back with the next link.
  await bloco.getByRole('button', { name: 'Religar o acesso deste computador' }).click();
  await expect(bloco).toContainText('Ligado');
  await paginaPc.goto(await agente.link());
  await expect(paginaPc).toHaveURL(/\/pc\/novo$/);
  await pessoa.close();
});
