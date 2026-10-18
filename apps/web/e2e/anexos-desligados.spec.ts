// Step 8, first caveat closed in step 14 (docs/etapa-4.md): with attachment upload OFF (the default
// in every environment, including production), the form tells the customer that sending files is
// not available yet, instead of offering it. This runs in the `pwa` project: its API instance (port
// 3101, see playwright.config.ts) starts with ANEXOS_ENVIO_ATIVO=false, the REAL server setting.
// (The other projects use a server with upload on, to test the attachment flow.)
import { expect, test } from '@playwright/test';
import { entrarComo } from './apoio';

test('com o envio de anexos desligado no servidor, o formulário avisa e não oferece arquivos', async ({
  page,
}) => {
  await entrarComo(page, 'cliente');
  // What the server really says (not a stub): upload is off.
  const formulario = await page.evaluate(async () => {
    const r = await fetch('/api/portal/formulario-chamado');
    return (await r.json()) as { anexos: { ativo: boolean } };
  });
  expect(formulario.anexos.ativo).toBe(false);

  await page.goto('/meus-chamados/novo');
  await expect(page.getByRole('heading', { level: 1, name: 'Abrir chamado' })).toBeVisible();
  await expect(
    page.getByText('O envio de arquivos ainda não está disponível.', { exact: false }),
  ).toBeVisible();
  // No way to pick a file, no drop zone, no "Anexar" control.
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /anexar|escolher arquivo|adicionar arquivo/i }),
  ).toHaveCount(0);
});

test('o servidor responde 503 ao envio de um arquivo, mesmo que alguém tente por fora da tela', async ({
  page,
}) => {
  await entrarComo(page, 'cliente');
  const resposta = await page.evaluate(async () => {
    const lista = await (await fetch('/api/portal/chamados')).json();
    const id =
      (lista[0] as { id: string } | undefined)?.id ?? '00000000-0000-4000-8000-000000000000';
    const corpo = new FormData();
    corpo.append('arquivo', new Blob(['x'], { type: 'text/plain' }), 'a.txt');
    const r = await fetch(`/api/chamados/${id}/anexos`, { method: 'POST', body: corpo });
    return r.status;
  });
  // Upload is off: 503, exactly (the route checks the switch before anything else).
  expect(resposta).toBe(503);
});
