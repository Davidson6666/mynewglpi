// The "Liberação em etapas" section of the administrator's screen "Versões do agente" in a real browser (both projects). The real flow
// creates a pilot for a machine and a whole customer, then ends it, so the database goes back to "no pilot" and the other specs are
// not affected. Resuming and promoting (which need a paused pilot or change the stable version) run against a mocked list.
import { expect, test, type Page } from '@playwright/test';
import type { PilotoDoAgente } from '@glpi/shared';
import { dadosAgente, entrarComo, semRolagemHorizontal } from './apoio';

async function abrirPelaConta(page: Page) {
  await page.getByRole('banner').locator('summary:not([aria-label])').click();
  await page.getByRole('link', { name: 'Versões do agente' }).click();
  await expect(page.getByRole('heading', { name: 'Versões do agente', level: 1 })).toBeVisible();
}

test('o administrador oferece uma versão em piloto a uma máquina e a um cliente, e encerra', async ({ page }, info) => {
  const dados = dadosAgente(info.project.name);
  await entrarComo(page, 'admin');
  await abrirPelaConta(page);

  const secao = page.getByRole('region', { name: 'Liberação em etapas' });
  await expect(secao.getByText('Nenhum piloto agora.')).toBeVisible();
  await semRolagemHorizontal(page);
  await secao.getByRole('button', { name: 'Oferecer em piloto…' }).click();

  const dialogo = page.getByRole('dialog', { name: 'Oferecer em piloto' });
  await expect(dialogo).toBeVisible();
  // No target yet: the button stays closed.
  await expect(dialogo.getByText('Nenhum alvo escolhido ainda.')).toBeVisible();
  await expect(dialogo.getByRole('button', { name: 'Oferecer em piloto' })).toBeDisabled();
  // Both published versions are newer than "no stable version".
  await dialogo.getByLabel('Versão').selectOption({ label: '0.7.0' });

  // A single machine of the customer.
  await dialogo.getByLabel('Buscar cliente').fill(dados.empresa);
  await dialogo.getByRole('listitem').filter({ hasText: dados.empresa }).getByRole('button', { name: 'Escolher máquinas' }).click();
  await dialogo.getByRole('button', { name: `Adicionar a máquina ${dados.maquinaNome}` }).click();
  await expect(dialogo.getByText('1 alvo escolhido')).toBeVisible();
  await expect(dialogo.getByRole('button', { name: `Adicionar a máquina ${dados.maquinaNome}` })).toBeDisabled();

  // A whole other customer.
  await dialogo.getByLabel('Buscar cliente').fill(`Empresa Pessoas ${info.project.name}`);
  await dialogo.getByRole('button', { name: 'Cliente inteiro' }).click();
  await expect(dialogo.getByText('2 alvos escolhidos')).toBeVisible();
  await semRolagemHorizontal(page);

  // The reason is required.
  await dialogo.getByRole('button', { name: 'Oferecer em piloto' }).click();
  await expect(dialogo.getByText('Explique o motivo em poucas palavras (pelo menos 3 letras).')).toBeVisible();
  await dialogo.getByLabel('Por quê? (fica registrado na auditoria)').fill('testar nas máquinas da loja');
  await dialogo.getByRole('button', { name: 'Oferecer em piloto' }).click();

  await expect(secao.getByText('O piloto 0.7.0 começou.')).toBeVisible();
  const cartao = secao.getByTestId('cartao-piloto');
  await expect(cartao.getByText('Em andamento')).toBeVisible();
  await expect(cartao.getByText(`Máquina ${dados.maquinaNome}`)).toBeVisible();
  await expect(cartao.getByText('Cliente inteiro:')).toBeVisible();
  await expect(cartao.getByText('Atualizaram')).toBeVisible();
  await expect(cartao.getByText('Sem sinal')).toBeVisible();
  await expect(cartao.getByRole('button', { name: 'Retomar' })).toHaveCount(0);
  await semRolagemHorizontal(page);

  // Promoting asks first; cancelling changes nothing.
  await cartao.getByRole('button', { name: 'Promover para estável' }).click();
  const promover = page.getByRole('dialog', { name: 'Promover para estável?' });
  await expect(promover).toBeVisible();
  await promover.getByRole('button', { name: 'Cancelar' }).click();
  await expect(cartao.getByText('Em andamento')).toBeVisible();

  // Ending asks for the reason too.
  await cartao.getByRole('button', { name: 'Encerrar piloto' }).click();
  const encerrar = page.getByRole('dialog', { name: 'Encerrar o piloto?' });
  await encerrar.getByRole('button', { name: 'Encerrar piloto' }).click();
  await expect(encerrar.getByText('Explique o motivo em poucas palavras (pelo menos 3 letras).')).toBeVisible();
  await encerrar.getByLabel('Por quê? (fica registrado na auditoria)').fill('já vi o que queria');
  await encerrar.getByRole('button', { name: 'Encerrar piloto' }).click();
  await expect(secao.getByText('O piloto 0.7.0 foi encerrado.')).toBeVisible();
  await expect(secao.getByText('Nenhum piloto agora.')).toBeVisible();
  await expect(secao.getByText('O último foi a versão 0.7.0: encerrado.')).toBeVisible();
});

test('piloto pausado mostra o aviso e o Retomar, e depois do Retomar aparece o Promover', async ({ page }) => {
  const pausado: PilotoDoAgente = {
    id: '11111111-1111-4111-8111-111111111111',
    plataforma: 'windows-amd64',
    versaoId: '22222222-2222-4222-8222-222222222222',
    versao: '0.7.0',
    estado: 'pausado',
    motivo: 'testar nas máquinas da loja',
    criadoEm: new Date().toISOString(),
    medirDesde: new Date().toISOString(),
    alvos: [{ clienteId: '33333333-3333-4333-8333-333333333333', clienteNome: 'Cliente de mentira', maquinaId: null, maquinaNome: null }],
    andamento: { maquinas: 5, atualizaram: 3, online: 1, semSinal: 2 },
  };
  let lista: PilotoDoAgente[] = [pausado];
  const corpos: unknown[] = [];
  await page.route('**/api/agente/pilotos', (rota) => rota.fulfill({ json: lista }));
  await page.route('**/api/agente/pilotos/*/*', async (rota) => {
    corpos.push(rota.request().postDataJSON());
    lista = [{ ...pausado, estado: 'ativo' }];
    await rota.fulfill({ json: lista[0] });
  });
  await entrarComo(page, 'admin');
  await abrirPelaConta(page);

  const secao = page.getByRole('region', { name: 'Liberação em etapas' });
  await expect(secao.getByText('Pausado', { exact: true })).toBeVisible();
  await expect(secao.getByText('O piloto está pausado: nenhuma máquina-alvo recebe versão nova até você retomar.', { exact: false })).toBeVisible();
  await expect(secao.getByText('Cliente inteiro:')).toBeVisible();
  await expect(secao.getByRole('button', { name: 'Promover para estável' })).toHaveCount(0);
  await semRolagemHorizontal(page);

  await secao.getByRole('button', { name: 'Retomar' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Retomar o piloto?' });
  await dialogo.getByLabel('Por quê? (fica registrado na auditoria)').fill('foi alarme falso');
  await dialogo.getByRole('button', { name: 'Retomar' }).click();
  await expect(secao.getByText('O piloto 0.7.0 voltou a ser oferecido.')).toBeVisible();
  expect(corpos).toEqual([{ motivo: 'foi alarme falso' }]);

  // Now active: the button to promote shows up and the one to resume goes away.
  await expect(secao.getByRole('button', { name: 'Promover para estável' })).toBeVisible();
  await expect(secao.getByRole('button', { name: 'Retomar' })).toHaveCount(0);
});
