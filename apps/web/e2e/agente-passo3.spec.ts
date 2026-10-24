// Stage 5, step 3 in a real browser, desktop and phone (docs/etapa-5.md): the divergent serial alert on the machine
// record and on the panel, the retention panel, what a customer never sees, and the screenshots kept as evidence in
// docs/capturas/etapa-5-passo-3/ (written only when CAPTURAS_PASSO3=1, so the normal suite does not rewrite them).
// It runs against the TEST database, with a FAKE agent (plain HTTP calls, like the Go agent makes).
import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dadosAgente, entrarComEmail, entrarComo, semRolagemHorizontal } from './apoio';

const IMPRESSAO = 'd'.repeat(64);
const PASTA_CAPTURAS = fileURLToPath(
  new URL('../../../docs/capturas/etapa-5-passo-3/', import.meta.url),
);
const NOME_BANNER = 'O serial digitado é diferente do que o agente leu nesta máquina.';

/** A unique serial per call: a pair of serials that was confirmed before must never hide the alert of a new test. */
const unico = (prefixo: string) =>
  `${prefixo}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`.toUpperCase();

function inventario(numeroSerie: string, programas = 0) {
  return {
    agente: { versao: '0.3.0', segundosAtivo: 60 },
    maquina: { nome: 'PC-DO-TESTE', fabricante: 'Dell Inc.', modelo: 'OptiPlex 7090', numeroSerie },
    sistema: { nome: 'Windows 11 Pro', versao: '23H2', build: '22631.4317', arquitetura: 'x64' },
    hardware: {
      processador: { modelo: 'Intel Core i5-11500', nucleos: 6 },
      memoriaTotalBytes: 17_179_869_184,
      discos: [
        {
          nome: 'C:',
          tipo: 'ssd',
          tamanhoBytes: 512_110_190_592,
          livreBytes: 200_000_000_000,
          numeroSerie: 'DISCO-E2E-001',
        },
      ],
    },
    rede: { macPrincipal: 'AA:BB:CC:DD:EE:77', ipv4: ['192.168.50.25'] },
    software: [
      { nome: 'Google Chrome', versao: '130.0.0.0', editor: 'Google LLC' },
      ...Array.from({ length: programas }, (_, i) => ({
        nome: `Programa extra ${i}`,
        versao: '1.0',
        editor: null,
      })),
    ],
    servicos: [{ nome: 'Spooler', estado: 'rodando' }],
    anydesk: { id: '555666777' },
  };
}

class AgenteFalso {
  private token = '';
  constructor(private readonly request: APIRequestContext) {}
  async registrar(codigo: string) {
    const r = await this.request.post('/api/agente/registrar', {
      data: { codigo, impressao: IMPRESSAO, versao: '0.3.0' },
    });
    expect(r.status()).toBe(201);
    this.token = ((await r.json()) as { token: string }).token;
  }
  async enviar(dados: ReturnType<typeof inventario>) {
    const r = await this.request.post('/api/agente/inventario', {
      headers: { authorization: `Bearer ${this.token}`, 'x-agente-impressao': IMPRESSAO },
      data: { chaveEnvio: crypto.randomUUID(), coletadoEm: new Date().toISOString(), dados },
    });
    expect(r.status()).toBe(200);
    return ((await r.json()) as { gravado: boolean }).gravado;
  }
}

/** A call from inside the signed-in page (cookies, and the Origin the API demands). */
async function chamar(page: Page, metodo: string, url: string, corpo?: object) {
  return page.evaluate(
    async ({ metodo, url, corpo }) => {
      const r = await fetch(url, {
        method: metodo,
        headers: { 'content-type': 'application/json' },
        body: corpo ? JSON.stringify(corpo) : undefined,
      });
      return {
        status: r.status,
        corpo: r.status === 204 ? null : await r.json().catch(() => null),
      };
    },
    { metodo, url, corpo },
  );
}

/** The machine of the project gets a TYPED serial and an enrolled fake agent that reports ANOTHER serial. */
async function prepararDivergencia(
  page: Page,
  request: APIRequestContext,
  maquinaId: string,
  digitado: string,
  coletado: string,
) {
  const edicao = await chamar(page, 'PATCH', `/api/maquinas/${maquinaId}`, { serial: digitado });
  expect([200, 204]).toContain(edicao.status);
  const codigo = await chamar(page, 'POST', `/api/maquinas/${maquinaId}/agente/codigo`, {});
  expect(codigo.status).toBe(201);
  const agente = new AgenteFalso(request);
  await agente.registrar(
    (codigo.corpo as { codigo: string }).codigo.replaceAll('-', '').toLowerCase(),
  );
  expect(await agente.enviar(inventario(coletado))).toBe(true);
  return agente;
}

async function captura(page: Page, nome: string, info: TestInfo) {
  if (process.env.CAPTURAS_PASSO3 !== '1') return;
  mkdirSync(PASTA_CAPTURAS, { recursive: true });
  await page.screenshot({
    path: `${PASTA_CAPTURAS}${nome}-${info.project.name}.png`,
    fullPage: true,
  });
}

function valorDe(page: Page, rotulo: string) {
  return page
    .locator('dt')
    .filter({ hasText: new RegExp(`^${rotulo}$`) })
    .locator('xpath=following-sibling::dd[1]');
}

test.describe('the divergent serial', () => {
  test('the banner shows both serials, "keep the typed one" ends it, and the history tells what happened', async ({
    page,
    request,
  }, testInfo) => {
    const dados = dadosAgente(testInfo.project.name);
    const digitado = unico('DIGITADO');
    const coletado = unico('COLETADO');
    await entrarComo(page, 'gestor');
    await prepararDivergencia(page, request, dados.maquinaPasso3Id, digitado, coletado);

    await page.goto(`/maquinas/${dados.maquinaPasso3Id}`);
    await expect(page.getByText(NOME_BANNER)).toBeVisible();
    await expect(page.getByText(digitado, { exact: true })).toBeVisible();
    await expect(page.getByText(coletado, { exact: true })).toBeVisible();
    await expect(page.getByText('O agente nunca troca o serial digitado.')).toBeVisible();
    await semRolagemHorizontal(page);
    await captura(page, 'ficha-banner-serial-divergente', testInfo);

    await page.getByRole('button', { name: 'Manter o digitado' }).click();
    await expect(page.getByText(NOME_BANNER)).toHaveCount(0);
    await page.reload();
    await expect(
      page.getByRole('heading', { level: 1, name: dados.maquinaPasso3Nome }),
    ).toBeVisible();
    await expect(page.getByText(NOME_BANNER)).toHaveCount(0);

    // The serial of the record is still the typed one, and it says "Digitado".
    await page.getByRole('tab', { name: 'Dados técnicos' }).click();
    await expect(valorDe(page, 'Serial')).toContainText(digitado);
    await expect(valorDe(page, 'Serial')).toContainText('Digitado');
    await semRolagemHorizontal(page);
    await captura(page, 'ficha-origem-dos-valores', testInfo);

    await page.getByRole('tab', { name: 'Agente' }).click();
    await expect(page.getByText(/Serial digitado confirmado/)).toBeVisible();
    await semRolagemHorizontal(page);
    await captura(page, 'ficha-aba-agente-confirmado', testInfo);

    await page.getByRole('tab', { name: 'Histórico' }).click();
    await expect(page.getByText('Serial divergente').first()).toBeVisible();
    await expect(
      page.getByText(`Digitado: ${digitado}. Coletado pelo agente: ${coletado}. Nada foi trocado.`),
    ).toBeVisible();
    await semRolagemHorizontal(page);
    await captura(page, 'ficha-historico-serial-divergente', testInfo);
  });

  test('"use the collected one" makes it the serial of the record and ends the alert', async ({
    page,
    request,
  }, testInfo) => {
    const dados = dadosAgente(testInfo.project.name);
    const coletado = unico('COLETADO');
    await entrarComo(page, 'gestor');
    await prepararDivergencia(page, request, dados.maquinaPasso3Id, unico('DIGITADO'), coletado);
    await page.goto(`/maquinas/${dados.maquinaPasso3Id}`);
    await expect(page.getByText(NOME_BANNER)).toBeVisible();
    await page.getByRole('button', { name: 'Usar o coletado' }).click();
    await expect(page.getByText(NOME_BANNER)).toHaveCount(0);
    await page.getByRole('tab', { name: 'Dados técnicos' }).click();
    await expect(valorDe(page, 'Serial')).toContainText(coletado);
  });

  test('the alert comes back when the agent collects another serial after a confirmation', async ({
    page,
    request,
  }, testInfo) => {
    const dados = dadosAgente(testInfo.project.name);
    await entrarComo(page, 'gestor');
    const agente = await prepararDivergencia(
      page,
      request,
      dados.maquinaPasso3Id,
      unico('DIGITADO'),
      unico('COLETADO'),
    );
    await page.goto(`/maquinas/${dados.maquinaPasso3Id}`);
    await page.getByRole('button', { name: 'Manter o digitado' }).click();
    await expect(page.getByText(NOME_BANNER)).toHaveCount(0);
    const outro = unico('TERCEIRO');
    expect(await agente.enviar(inventario(outro, 1))).toBe(true);
    await page.reload();
    await expect(page.getByText(NOME_BANNER)).toBeVisible();
    await expect(page.getByText(outro, { exact: true })).toBeVisible();
  });

  test('the card of the panel lists the machine and drops it when it is confirmed', async ({
    page,
    request,
  }, testInfo) => {
    const dados = dadosAgente(testInfo.project.name);
    const digitado = unico('DIGITADO');
    const coletado = unico('COLETADO');
    await entrarComo(page, 'gestor');
    await prepararDivergencia(page, request, dados.maquinaPasso3Id, digitado, coletado);
    await page.goto('/painel');
    const cartao = page.getByRole('region', { name: /Seriais divergentes/ });
    await expect(cartao).toBeVisible();
    const item = cartao.getByRole('link', { name: new RegExp(dados.maquinaPasso3Nome) });
    await expect(item).toBeVisible();
    await expect(item).toContainText(digitado);
    await expect(item).toContainText(coletado);
    await semRolagemHorizontal(page);
    await captura(page, 'painel-cartao-serial-divergente', testInfo);

    await item.click();
    await expect(page.getByText(NOME_BANNER)).toBeVisible();
    await page.getByRole('button', { name: 'Manter o digitado' }).click();
    await expect(page.getByText(NOME_BANNER)).toHaveCount(0);
    await page.goto('/painel');
    await expect(
      cartao.getByRole('link', { name: new RegExp(dados.maquinaPasso3Nome) }),
    ).toHaveCount(0);
  });

  test('a customer user sees nothing of it: no serial, no alert, no button, no technical data', async ({
    page,
    request,
    browser,
  }, testInfo) => {
    const dados = dadosAgente(testInfo.project.name);
    const digitado = unico('DIGITADO');
    const coletado = unico('COLETADO');
    await entrarComo(page, 'gestor');
    await prepararDivergencia(page, request, dados.maquinaPasso3Id, digitado, coletado);

    const contexto = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: page.viewportSize() ?? undefined,
      locale: 'pt-BR',
    });
    const cliente = await contexto.newPage();
    try {
      await entrarComEmail(cliente, dados.clienteEmail);
      for (const url of ['/minhas-maquinas', `/minhas-maquinas/${dados.maquinaPasso3Id}`]) {
        await cliente.goto(url);
        await cliente.waitForLoadState('networkidle');
        const corpo = await cliente.locator('body').innerText();
        for (const proibido of [
          digitado,
          coletado,
          'SN-',
          'Serial divergente',
          NOME_BANNER,
          'Manter o digitado',
          'Usar o coletado',
          'AnyDesk',
          '555666777',
          'Coletado pelo agente',
        ]) {
          expect(corpo, `${url} mostra ${proibido}`).not.toContain(proibido);
        }
        await semRolagemHorizontal(cliente);
      }
      await cliente.goto(`/minhas-maquinas/${dados.maquinaPasso3Id}`);
      await captura(cliente, 'cliente-ficha-sem-inventario', testInfo);
      // The routes of the alert and of the retention do not exist for a customer.
      const rotas = await cliente.evaluate(async (id) => {
        const status = async (m: string, u: string) =>
          (
            await fetch(u, {
              method: m,
              headers: { 'content-type': 'application/json' },
              body: m === 'POST' ? '{}' : undefined,
            })
          ).status;
        return [
          await status('GET', '/api/maquinas/serial-divergente'),
          await status('GET', `/api/maquinas/${id}/agente`),
          await status('POST', `/api/maquinas/${id}/agente/serial-confirmar`),
          await status('GET', '/api/inventario/retencao'),
          await status('POST', '/api/inventario/retencao'),
        ];
      }, dados.maquinaPasso3Id);
      for (const s of rotas) expect([403, 404]).toContain(s);
    } finally {
      await contexto.close();
    }
  });
});

test.describe('the retention of the inventory', () => {
  /** Ages the oldest snapshots of the machine (the test database, as its owner). */
  async function envelhecer(maquinaId: string, dias: number) {
    const req = createRequire(new URL('../../api/package.json', import.meta.url));
    const pg = req('pg') as {
      Pool: new (o: { connectionString?: string }) => {
        query: (sql: string, valores: unknown[]) => Promise<unknown>;
        end: () => Promise<void>;
      };
    };
    const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_OWNER_URL });
    try {
      await pool.query(
        `update inventario_snapshot set recebido_em = now() - make_interval(days => $2)
         where maquina_id = $1 and id <> (select id from inventario_snapshot where maquina_id = $1 order by recebido_em desc, id desc limit 1)`,
        [maquinaId, dias],
      );
    } finally {
      await pool.end();
    }
  }

  test('the administrator sees the period (provisional) and runs it; a snapshot older than the period goes, the latest stays', async ({
    page,
    request,
  }, testInfo) => {
    const dados = dadosAgente(testInfo.project.name);
    await entrarComo(page, 'gestor');
    const agente = await prepararDivergencia(
      page,
      request,
      dados.maquinaPasso3Id,
      unico('DIGITADO'),
      unico('COLETADO'),
    );
    await agente.enviar(inventario(unico('S'), 2));
    await agente.enviar(inventario(unico('S'), 3));
    await envelhecer(dados.maquinaPasso3Id, 800);

    // The manager sees the card but cannot run it.
    await page.goto('/painel');
    const cartao = page.getByRole('region', { name: 'Retenção do inventário' });
    await expect(cartao).toBeVisible();
    await expect(cartao.getByText('Provisório')).toBeVisible();
    await expect(cartao.getByText(/prazo mínimo é de 30 dias/)).toBeVisible();
    await expect(cartao.getByRole('button', { name: 'Executar agora' })).toHaveCount(0);
    await expect(cartao.getByText(/Só o administrador pode executar/)).toBeVisible();
    await semRolagemHorizontal(page);
    await captura(page, 'painel-retencao-gestor', testInfo);

    // The administrator runs it, after a confirmation that says it cannot be undone.
    await page.context().clearCookies();
    await entrarComo(page, 'admin');
    await page.goto('/painel');
    const cartaoAdmin = page.getByRole('region', { name: 'Retenção do inventário' });
    await cartaoAdmin.getByRole('button', { name: 'Executar agora' }).click();
    const dialogo = page.getByRole('dialog', { name: 'Executar a retenção agora?' });
    await expect(dialogo).toBeVisible();
    await expect(dialogo.getByText('Isso não pode ser desfeito.')).toBeVisible();
    await semRolagemHorizontal(page);
    await captura(page, 'painel-retencao-confirmacao', testInfo);
    await dialogo.getByRole('button', { name: 'Executar a retenção' }).click();
    await expect(dialogo).toBeHidden();
    await expect(cartaoAdmin.getByText(/Executado: [1-9]\d* versões? removidas?\./)).toBeVisible();
    // The list keeps the runs of the earlier projects of the same run too: look at the newest one.
    await expect(cartaoAdmin.getByText(/Manual/).first()).toBeVisible();
    await semRolagemHorizontal(page);
    await captura(page, 'painel-retencao-executada', testInfo);

    // The latest inventory is still on the record.
    await page.goto(`/maquinas/${dados.maquinaPasso3Id}`);
    await page.getByRole('tab', { name: 'Agente' }).click();
    await page.getByRole('button', { name: 'Ver inventário' }).click();
    await expect(page.getByText('Google Chrome')).toBeVisible();
    // The list shows each program with its version in one line.
    await expect(page.getByText(/Programa extra 2 · 1.0/)).toBeVisible();
    await expect(page.getByText('Programas instalados (4 de 4)')).toBeVisible();
  });
});

test.describe('after a revocation', () => {
  test('the record shows "Sem agente" and no inventory, and the API answers 200 with null', async ({
    page,
    request,
  }, testInfo) => {
    const dados = dadosAgente(testInfo.project.name);
    await entrarComo(page, 'gestor');
    await prepararDivergencia(
      page,
      request,
      dados.maquinaPasso3Id,
      unico('DIGITADO'),
      unico('COLETADO'),
    );
    await page.goto(`/maquinas/${dados.maquinaPasso3Id}`);
    await page.getByRole('tab', { name: 'Agente' }).click();
    await page.getByRole('button', { name: 'Ver inventário' }).click();
    await expect(page.getByText('Google Chrome')).toBeVisible();
    const antes = await chamar(page, 'GET', `/api/maquinas/${dados.maquinaPasso3Id}/inventario`);
    expect(antes.status).toBe(200);
    expect((antes.corpo as { inventario: unknown }).inventario).not.toBeNull();

    await page.reload();
    await page.getByRole('tab', { name: 'Agente' }).click();
    await page.getByRole('button', { name: 'Revogar agente' }).click();
    const dialogo = page.getByRole('dialog', { name: 'Revogar agente?' });
    await dialogo.getByRole('button', { name: 'Revogar agente' }).click();
    await expect(dialogo).toBeHidden();
    await expect(valorDe(page, 'Situação')).toHaveText('Sem agente');
    await expect(page.getByRole('heading', { name: 'Inventário coletado' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Ver inventário' })).toHaveCount(0);
    await expect(page.getByText('Google Chrome')).toHaveCount(0);
    await semRolagemHorizontal(page);
    await captura(page, 'ficha-agente-revogado-sem-inventario', testInfo);

    const depois = await chamar(page, 'GET', `/api/maquinas/${dados.maquinaPasso3Id}/inventario`);
    expect(depois.status).toBe(200);
    expect(depois.corpo).toEqual({ inventario: null });
  });
});
