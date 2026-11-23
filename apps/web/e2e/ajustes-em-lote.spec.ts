// The Windows tweaks screen in the layout of the reference tool (2026-11-21; docs/superpowers/specs/2026-11-21-tela-de-ajustes-como-o-christitus.md).
// The manager ticks two tweaks, the confirmation lists both, nothing is sent before "Confirmar", and "Confirmar" sends one request per tweak.
// Both projects (celular and desktop); no horizontal scroll.
import { ROTULO_AJUSTE } from '@glpi/shared';
import { expect, test } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

test('marcar, confirmar a lista e enviar um pedido por ajuste', async ({ page }, info) => {
  test.setTimeout(90_000); // long on purpose: 60 labels, a batch and the machine answering in turn
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Lote');
  const origin = new URL(page.url()).origin;
  const detalhe = (await (await page.request.get(`/api/clientes/${cliente.id}`)).json()) as { unidades: { id: string }[] };
  const nome = `PC-LOTE-${info.project.name}`;
  const m = await page.request.post('/api/maquinas', {
    data: { clienteId: cliente.id, unidadeId: detalhe.unidades[0]!.id, nome },
    headers: { origin },
  });
  expect(m.status(), await m.text()).toBe(201);
  const maquinaId = ((await m.json()) as { id: string }).id;

  const gerado = await page.request.post(`/api/maquinas/${maquinaId}/agente/codigo`, { data: {}, headers: { origin } });
  const { codigo } = (await gerado.json()) as { codigo: string };
  const impressao = (info.project.name === 'celular' ? 'e' : 'f').repeat(64);
  const reg = await page.request.post('/api/agente/registrar', { data: { codigo, impressao, versao: '0.26.0' } });
  expect(reg.status(), await reg.text()).toBe(201);
  const { token } = (await reg.json()) as { token: string };
  const bat = await page.request.post('/api/agente/batimento', {
    headers: { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao },
    data: { versao: '0.26.0' },
  });
  expect(bat.status(), await bat.text()).toBe(200);
  const ativar = await page.request.put(`/api/clientes/${cliente.id}/acoes-remotas`, { data: { ativas: true }, headers: { origin } });
  expect(ativar.status(), await ativar.text()).toBeLessThan(300);

  await page.goto(`/maquinas/${maquinaId}`);
  await page.getByRole('tab', { name: 'Ajustes' }).click();
  await expect(page.getByRole('heading', { name: 'Essential Tweaks' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Customize Preferences' })).toBeVisible();

  // Tick two tweaks: nothing is sent yet.
  await page.getByRole('checkbox', { name: ROTULO_AJUSTE.indexacao_desligar }).check();
  await page.getByRole('checkbox', { name: ROTULO_AJUSTE.wpbt_desligar }).check();
  await expect(page.getByText('2 marcado(s)')).toBeVisible();

  // The confirmation lists both, in the order of the screen, before anything is sent.
  await page.getByRole('button', { name: 'Run Tweaks' }).click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toContainText(ROTULO_AJUSTE.wpbt_desligar);
  await expect(dialogo).toContainText(ROTULO_AJUSTE.indexacao_desligar);
  await semRolagemHorizontal(page);

  // Cancelling sends nothing.
  await dialogo.getByRole('button', { name: 'Cancelar' }).click();
  const semPedidos = await page.request.get(`/api/maquinas/${maquinaId}/acoes`);
  expect(((await semPedidos.json()) as unknown[]).length).toBe(0);

  // Confirming sends one request per tweak.
  await page.getByRole('button', { name: 'Run Tweaks' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click();

  // The server takes one pending action per machine: the screen sends the second only after the agent answers the first.
  const headers = { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao };
  const recebidos: string[] = [];
  for (let i = 0; i < 2; i++) {
    let recebida: { id: string; acao: string; alvo?: string }[] = [];
    await expect
      .poll(
        async () => {
          const r = (await (await page.request.get('/api/agente/acoes?espera=0', { headers })).json()) as {
            acoes: { id: string; acao: string; alvo?: string }[];
          };
          recebida = r.acoes;
          return recebida.length;
        },
        { timeout: 15_000 },
      )
      .toBe(1);
    recebidos.push(`${recebida[0]!.acao}:${recebida[0]!.alvo}`);
    const relato = await page.request.post(`/api/agente/acoes/${recebida[0]!.id}/resultado`, {
      headers,
      data: { resultado: 'concluida', codigo: 'ok' },
    });
    expect(relato.status(), await relato.text()).toBe(200);
  }
  // The screen order: wpbt_desligar comes before indexacao_desligar in the Essential list.
  expect(recebidos).toEqual(['ajuste_aplicar:wpbt_desligar', 'ajuste_aplicar:indexacao_desligar']);
  await expect(page.getByText(/pedido\(s\) enviado\(s\)/)).toBeVisible({ timeout: 15_000 });
});
