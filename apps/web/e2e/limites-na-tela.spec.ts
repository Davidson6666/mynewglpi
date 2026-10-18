// Criteria 8 and 19 of stage 4 (docs/etapa-4.md) as the CUSTOMER sees them, in a real browser. The
// API and the database already prove the limits (anexos-api.test.ts, portal-db.isolamento.test.ts,
// portal-abrir.test.ts); these tests prove the screen says so in plain Portuguese, keeps what the
// person typed and creates nothing. Both projects (celular and desktop).
import { expect, test, type Page } from '@playwright/test';
import { dadosPasso13, entrarComEmail, entrarComo, semRolagemHorizontal } from './apoio';

const MB = 1024 * 1024;

async function abrirFormulario(page: Page): Promise<void> {
  await page.goto('/meus-chamados/novo');
  await expect(page.getByRole('heading', { level: 1, name: 'Abrir chamado' })).toBeVisible();
  // The form data (units, machines, the attachment limits) has arrived.
  await expect(page.getByLabel('Anexos (opcional)')).toBeVisible();
}

async function totalDeChamados(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const r = await fetch('/api/portal/chamados?encerrados=true');
    return ((await r.json()) as unknown[]).length;
  });
}

test.describe('criterion 8: attachment size, on the screen', () => {
  async function preencher(page: Page, titulo: string): Promise<void> {
    await page.getByRole('radio', { name: /Normal/ }).check();
    await page.getByLabel('Título curto').fill(titulo);
    await page.getByLabel('Descrição').fill('Chamado de teste do limite de tamanho dos anexos.');
  }

  test('a file above 10 MB is refused with a plain message, the text stays, and no ticket is created', async ({
    page,
  }) => {
    await entrarComo(page, 'cliente');
    const antes = await totalDeChamados(page);
    await abrirFormulario(page);
    await preencher(page, 'Anexo grande demais');
    // The form says the limit before anything goes wrong.
    await expect(page.getByText(/de 10,0 MB cada/)).toBeVisible();
    await page.getByLabel('Anexos (opcional)').setInputFiles({
      name: 'grande.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.alloc(10 * MB + 1024, 1),
    });
    await page.getByRole('button', { name: 'Enviar chamado' }).click();
    await expect(page.getByText('O arquivo grande.pdf passa de 10,0 MB.')).toBeVisible();
    // Still on the form, with what was typed, and nothing was created.
    await expect(page.getByRole('heading', { level: 1, name: 'Abrir chamado' })).toBeVisible();
    await expect(page.getByLabel('Título curto')).toHaveValue('Anexo grande demais');
    await expect(page.getByLabel('Descrição')).toHaveValue(/limite de tamanho/);
    expect(await totalDeChamados(page)).toBe(antes);
    await semRolagemHorizontal(page);
  });

  test('files that together pass 25 MB are refused, and more than 5 files are refused', async ({
    page,
  }) => {
    await entrarComo(page, 'cliente');
    const antes = await totalDeChamados(page);
    await abrirFormulario(page);
    await preencher(page, 'Anexos demais');
    const arquivo = (nome: string, tamanho: number) => ({
      name: nome,
      mimeType: 'application/pdf',
      buffer: Buffer.alloc(tamanho, 1),
    });
    // 3 files of 9 MB: each is fine, together they are 27 MB.
    await page
      .getByLabel('Anexos (opcional)')
      .setInputFiles([
        arquivo('a.pdf', 9 * MB),
        arquivo('b.pdf', 9 * MB),
        arquivo('c.pdf', 9 * MB),
      ]);
    await page.getByRole('button', { name: 'Enviar chamado' }).click();
    await expect(page.getByText('Os arquivos juntos passam de 25,0 MB.')).toBeVisible();
    // Six small files: more than the 5 allowed.
    await page
      .getByLabel('Anexos (opcional)')
      .setInputFiles(['1', '2', '3', '4', '5', '6'].map((n) => arquivo(`${n}.pdf`, 1024)));
    await page.getByRole('button', { name: 'Enviar chamado' }).click();
    await expect(page.getByText('Escolha até 5 arquivos.')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Abrir chamado' })).toBeVisible();
    expect(await totalDeChamados(page)).toBe(antes);
    await semRolagemHorizontal(page);
  });

  test('the limits shown on the form are the real ones (10 MB, 25 MB, 5 files), from the server', async ({
    page,
  }) => {
    await entrarComo(page, 'cliente');
    await abrirFormulario(page);
    await expect(
      page.getByText(/Até 5 arquivos, de 10,0 MB cada, e 25,0 MB no total\./),
    ).toBeVisible();
  });
});

test.describe('criterion 19: 20 tickets in the last hour, on the screen', () => {
  test('the 21st attempt is refused with a plain message, the text stays, and nothing is created', async ({
    page,
  }, testInfo) => {
    const pessoa = dadosPasso13(testInfo.project.name).limite20;
    await entrarComEmail(page, pessoa.email);
    // The person really is at the limit: 20 tickets, all opened in the last hour.
    expect(await totalDeChamados(page)).toBe(20);

    await abrirFormulario(page);
    await page.getByRole('radio', { name: /Normal/ }).check();
    await page.getByLabel('Título curto').fill('Chamado número vinte e um');
    await page.getByLabel('Descrição').fill('Este já passa do limite de chamados por hora.');
    await page.getByRole('button', { name: 'Enviar chamado' }).click();

    await expect(
      page.getByText(
        'Você abriu muitos chamados na última hora. Aguarde um pouco e tente de novo.',
      ),
    ).toBeVisible();
    // Still on the form, nothing typed was lost, and no 21st ticket exists.
    await expect(page.getByRole('heading', { level: 1, name: 'Abrir chamado' })).toBeVisible();
    await expect(page.getByLabel('Título curto')).toHaveValue('Chamado número vinte e um');
    await expect(page.getByLabel('Descrição')).toHaveValue(/passa do limite/);
    expect(await totalDeChamados(page)).toBe(20);
    await semRolagemHorizontal(page);
  });

  test('sending the same attempt again keeps answering the same, and still creates nothing', async ({
    page,
  }, testInfo) => {
    const pessoa = dadosPasso13(testInfo.project.name).limite20;
    await entrarComEmail(page, pessoa.email);
    await abrirFormulario(page);
    await page.getByRole('radio', { name: /Normal/ }).check();
    await page.getByLabel('Título curto').fill('Mais um chamado');
    await page.getByLabel('Descrição').fill('Tentando de novo, ainda dentro da mesma hora.');
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      await page.getByRole('button', { name: 'Enviar chamado' }).click();
      await expect(page.getByText(/Você abriu muitos chamados na última hora/)).toBeVisible();
    }
    expect(await totalDeChamados(page)).toBe(20);
  });
});
