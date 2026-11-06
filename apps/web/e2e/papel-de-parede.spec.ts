// The wallpaper in a real browser (David, 2026-11-06): mark the machines of a unit or of a sector, choose the picture by dragging or clicking,
// see it before applying, apply to the marked machines (one refusal does not stop the others), and see the current wallpaper of one machine.
// Both projects (celular and desktop); no horizontal scroll. The agents are played by the test (the real one is proved on a real machine).
import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

// A 1x1 PNG and a 1x1 JPEG (valid files).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function inventario(nome: string) {
  return {
    agente: { versao: '0.21.0', segundosAtivo: 60 },
    maquina: { nome, fabricante: 'Dell Inc.', modelo: 'OptiPlex 7090', numeroSerie: null },
    sistema: { nome: 'Windows 11 Pro', versao: '24H2', build: '26100', arquitetura: 'x64' },
    hardware: {
      processador: { modelo: 'Intel(R) Core(TM) i5-12400', nucleos: 6 },
      memoriaTotalBytes: 17_179_869_184,
      discos: [
        {
          nome: 'C:',
          tipo: 'ssd',
          tamanhoBytes: 512_110_190_592,
          livreBytes: 300_000_000_000,
          numeroSerie: null,
        },
      ],
    },
    rede: { macPrincipal: 'AA:BB:CC:DD:EE:03', ipv4: ['192.168.1.40'] },
    software: [],
    servicos: [],
    anydesk: { id: null },
  };
}

/** A machine that is a "fake agent": enrolled, approved and online, so the test can answer its actions the way the agent would. */
interface AgenteDoTeste {
  nome: string;
  token: string;
  impressao: string;
}

async function origem(page: Page) {
  return { origin: new URL(page.url()).origin };
}

async function clienteComDuasMaquinasOnline(
  page: Page,
  request: APIRequestContext,
  info: TestInfo,
) {
  const sufixo = `${info.project.name}-${Date.now().toString(36)}`;
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Papel');
  const cabecalhos = await origem(page);
  // The customer turns the remote actions on (the screen has a switch; the API is the same call).
  const ligar = await page.request.put(`/api/clientes/${cliente.id}/acoes-remotas`, {
    data: { ativas: true },
    headers: cabecalhos,
  });
  expect(ligar.status()).toBe(200);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Implantação' }).click();
  await page.getByRole('button', { name: 'Gerar código de implantação' }).click();
  await page
    .getByRole('dialog', { name: 'Gerar código de implantação' })
    .getByRole('button', { name: 'Gerar código' })
    .click();
  const dialogo = page.getByRole('dialog', { name: 'Código de implantação', exact: true });
  const codigo = (await dialogo.getByText(/^IMPL(-[A-HJ-KM-NP-Z2-9]{4}){4}$/).textContent()) ?? '';
  await dialogo.getByRole('button', { name: 'Fechar' }).last().click();

  const agentes: AgenteDoTeste[] = [];
  for (const prefixo of ['PC-PAPEL-A', 'PC-PAPEL-B']) {
    const nome = `${prefixo}-${sufixo}`;
    const impressao = randomBytes(32).toString('hex');
    const r = await request.post('/api/agente/implantar', {
      data: { codigo, nome, impressao, versao: '0.21.0' },
    });
    expect(r.status()).toBe(201);
    const { token } = (await r.json()) as { token: string };
    const inv = await request.post('/api/agente/inventario', {
      headers: { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao },
      data: {
        chaveEnvio: crypto.randomUUID(),
        coletadoEm: new Date().toISOString(),
        dados: inventario(nome),
      },
    });
    expect(inv.status()).toBe(200);
    agentes.push({ nome, token, impressao });
  }
  await page.reload();
  for (const a of agentes) {
    await page.getByRole('button', { name: `Aprovar a máquina ${a.nome}` }).click();
    await expect(page.getByRole('button', { name: `Aprovar a máquina ${a.nome}` })).toHaveCount(0);
  }
  for (const a of agentes) {
    const b = await request.post('/api/agente/batimento', {
      headers: { authorization: `Bearer ${a.token}`, 'x-agente-impressao': a.impressao },
      data: { versao: '0.21.0' },
    });
    expect(b.status()).toBe(200);
  }
  return { cliente, agentes };
}

/** What the agent does: asks for the work, downloads the picture (when there is one) and reports the result. */
async function agenteResponde(
  request: APIRequestContext,
  a: AgenteDoTeste,
  resultado: { resultado: string; codigo: string; detalhes?: string[] },
) {
  const cab = { authorization: `Bearer ${a.token}`, 'x-agente-impressao': a.impressao };
  const r = await request.get('/api/agente/acoes?espera=0', { headers: cab });
  expect(r.status()).toBe(200);
  const { acoes } = (await r.json()) as {
    acoes: { id: string; acao: string; imagemSha256?: string }[];
  };
  expect(acoes).toHaveLength(1);
  const acao = acoes[0]!;
  if (acao.acao === 'papel_de_parede_aplicar') {
    const img = await request.get(`/api/agente/acoes/${acao.id}/imagem`, { headers: cab });
    expect(img.status()).toBe(200);
  }
  const fim = await request.post(`/api/agente/acoes/${acao.id}/resultado`, {
    headers: cab,
    data: resultado,
  });
  expect(fim.status()).toBe(200);
  return acao;
}

async function criarEstrutura(page: Page) {
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Grupos');
  const cab = await origem(page);
  const u2 = await page.request.post(`/api/clientes/${cliente.id}/unidades`, {
    data: { nome: 'Filial' },
    headers: cab,
  });
  const unidade2 = ((await u2.json()) as { id: string }).id;
  const unidades = (await (await page.request.get(`/api/clientes/${cliente.id}`)).json()) as {
    unidades: { id: string; nome: string }[];
  };
  const unidade1 = unidades.unidades.find((u) => u.nome === 'Matriz')!.id;
  const s = await page.request.post(`/api/unidades/${unidade2}/setores`, {
    data: { nome: 'Recepção' },
    headers: cab,
  });
  expect(s.status()).toBe(201);
  const setor = ((await s.json()) as { id: string }).id;
  const nova = async (nome: string, unidadeId: string, setorId?: string) => {
    const r = await page.request.post('/api/maquinas', {
      data: { clienteId: cliente.id, unidadeId, nome, ...(setorId ? { setorId } : {}) },
      headers: cab,
    });
    expect(r.status(), await r.text()).toBe(201);
  };
  await nova('MQ-MATRIZ', unidade1);
  await nova('MQ-FILIAL-SOLTA', unidade2);
  await nova('MQ-FILIAL-RECEPCAO', unidade2, setor);
  return cliente;
}

test('marcar uma unidade ou um setor marca só as máquinas dele', async ({ page }) => {
  const cliente = await criarEstrutura(page);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Máquinas' }).click();
  const caixa = (nome: string) => page.getByRole('checkbox', { name: nome, exact: true });

  await page.getByRole('checkbox', { name: 'Marcar todas as máquinas da unidade Matriz' }).check();
  await expect(caixa('Marcar MQ-MATRIZ')).toBeChecked();
  await expect(caixa('Marcar MQ-FILIAL-SOLTA')).not.toBeChecked();
  await expect(caixa('Marcar MQ-FILIAL-RECEPCAO')).not.toBeChecked();
  await expect(page.getByText('1 máquina marcada')).toBeVisible();
  // The unit stays open: the box does not fold it.
  await expect(page.getByRole('link', { name: /MQ-MATRIZ/ }).first()).toBeVisible();

  await page
    .getByRole('checkbox', { name: 'Marcar todas as máquinas da unidade Matriz' })
    .uncheck();
  await page.getByRole('checkbox', { name: 'Marcar todas as máquinas do setor Recepção' }).check();
  await expect(caixa('Marcar MQ-FILIAL-RECEPCAO')).toBeChecked();
  await expect(caixa('Marcar MQ-FILIAL-SOLTA')).not.toBeChecked();
  await expect(caixa('Marcar MQ-MATRIZ')).not.toBeChecked();
  // The unit of that sector is now half marked.
  const unidade = page.getByRole('checkbox', {
    name: 'Marcar todas as máquinas da unidade Filial',
  });
  expect(await unidade.evaluate((el: HTMLInputElement) => el.indeterminate)).toBe(true);
  await unidade.check();
  await expect(page.getByText('2 máquinas marcadas')).toBeVisible();
  await semRolagemHorizontal(page);
});

test('a janela do papel de parede escolhe a imagem por clicar ou por arrastar, mostra a prévia e recusa o que não serve', async ({
  page,
}) => {
  const cliente = await criarEstrutura(page);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Máquinas' }).click();
  await page.getByRole('checkbox', { name: 'Marcar MQ-MATRIZ', exact: true }).check();
  await page.getByRole('button', { name: 'Trocar papel de parede' }).click();
  const janela = page.getByRole('dialog', { name: /Trocar o papel de parede/ });
  await expect(janela).toBeVisible();
  await expect(janela.getByText(/Vai trocar o papel de parede da máquina MQ-MATRIZ/)).toBeVisible();
  const aplicar = janela.getByRole('button', { name: 'Aplicar' });
  await expect(aplicar).toBeDisabled();
  const entrada = janela.getByLabel('Imagem do papel de parede');

  // Wrong type: said in Portuguese, nothing is chosen.
  await entrada.setInputFiles({
    name: 'nota.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('isto não é imagem'),
  });
  await expect(janela.getByText('Escolha uma imagem JPG ou PNG.')).toBeVisible();
  await expect(aplicar).toBeDisabled();
  // Too big: the limit is 10 MB.
  await entrada.setInputFiles({
    name: 'enorme.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(11 * 1024 * 1024, 1),
  });
  await expect(janela.getByText('A imagem passa de 10 MB.')).toBeVisible();
  await expect(aplicar).toBeDisabled();

  // By clicking (the input is what the click opens).
  await entrada.setInputFiles({ name: 'papel.png', mimeType: 'image/png', buffer: PNG });
  await expect(janela.getByRole('img', { name: 'Prévia do papel de parede' })).toBeVisible();
  await expect(janela.getByText('papel.png')).toBeVisible();
  await expect(aplicar).toBeEnabled();

  // By dragging: a new picture dropped on the area replaces it.
  const area = janela.getByTestId('area-do-papel');
  const dados = await page.evaluateHandle((base64: string) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const t = new DataTransfer();
    t.items.add(new File([bytes], 'arrastada.png', { type: 'image/png' }));
    return t;
  }, PNG.toString('base64'));
  await area.dispatchEvent('drop', { dataTransfer: dados });
  await expect(janela.getByText('arrastada.png')).toBeVisible();

  await janela.getByLabel('Como a imagem ocupa a tela').selectOption('ajustar');
  await expect(janela.getByLabel('Como a imagem ocupa a tela')).toHaveValue('ajustar');
  await semRolagemHorizontal(page);
});

test('aplicar em duas máquinas: cada uma recebe a imagem; o resultado de cada uma aparece na ficha', async ({
  page,
  request,
}, info) => {
  const { cliente, agentes } = await clienteComDuasMaquinasOnline(page, request, info);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Máquinas' }).click();
  await page.getByRole('checkbox', { name: 'Marcar todas as máquinas da unidade Matriz' }).check();
  await expect(page.getByText('2 máquinas marcadas')).toBeVisible();
  await page.getByRole('button', { name: 'Trocar papel de parede' }).click();
  const janela = page.getByRole('dialog', { name: /Trocar o papel de parede/ });
  await janela
    .getByLabel('Imagem do papel de parede')
    .setInputFiles({ name: 'papel.png', mimeType: 'image/png', buffer: PNG });
  await janela.getByRole('button', { name: 'Aplicar' }).click();
  await expect(janela.getByText(/2 máquinas receberam o pedido/)).toBeVisible();

  // The two agents answer: one changes it, the other finds nobody logged in.
  const a1 = await agenteResponde(request, agentes[0]!, {
    resultado: 'concluida',
    codigo: 'trocado',
  });
  const a2 = await agenteResponde(request, agentes[1]!, {
    resultado: 'falhou',
    codigo: 'ninguem_logado',
  });
  expect(a1.acao).toBe('papel_de_parede_aplicar');
  expect(a2.acao).toBe('papel_de_parede_aplicar');
  await janela.getByRole('button', { name: 'Fechar' }).last().click();

  await page
    .getByRole('link', { name: new RegExp(agentes[0]!.nome) })
    .first()
    .click();
  await page.getByRole('tab', { name: 'Ações' }).click();
  await expect(page.getByText('O papel de parede foi trocado.')).toBeVisible();
  await page.goBack();
  await page.getByRole('tab', { name: 'Máquinas' }).click();
  await page
    .getByRole('link', { name: new RegExp(agentes[1]!.nome) })
    .first()
    .click();
  await page.getByRole('tab', { name: 'Ações' }).click();
  await expect(page.getByText(/Ninguém está logado no computador agora/)).toBeVisible();
  await semRolagemHorizontal(page);
});

test('ver o papel de parede atual mostra o tipo e o nome do arquivo, sem a pasta', async ({
  page,
  request,
}, info) => {
  const { cliente, agentes } = await clienteComDuasMaquinasOnline(page, request, info);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Máquinas' }).click();
  await page
    .getByRole('link', { name: new RegExp(agentes[0]!.nome) })
    .first()
    .click();
  await page.getByRole('tab', { name: 'Ações' }).click();
  await page.getByRole('button', { name: 'Ver o papel de parede atual' }).click();
  // The agent only asks after the request was made.
  const pedido = page.waitForResponse(
    (r) => /\/api\/maquinas\/[^/]+\/acoes$/.test(r.url()) && r.request().method() === 'POST',
  );
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click();
  expect((await pedido).status()).toBe(201);

  await agenteResponde(request, agentes[0]!, {
    resultado: 'concluida',
    codigo: 'lido',
    detalhes: [
      'Tipo: imagem',
      'Arquivo: praia.jpg',
      'Estilo: preencher a tela',
      'É outro arquivo, não foi aplicado pela Cybertec.',
    ],
  });
  const historico = page.getByRole('region', { name: 'Histórico de ações' });
  await expect(historico.getByText('Tipo: imagem')).toBeVisible({ timeout: 15_000 });
  await expect(historico.getByText('Arquivo: praia.jpg')).toBeVisible();
  await expect(historico.getByText('Estilo: preencher a tela')).toBeVisible();
  await expect(historico.getByText(/Users|Pictures|\\/)).toHaveCount(0);
  await semRolagemHorizontal(page);
});

test('na ficha, a ação "Trocar o papel de parede" abre a mesma janela para a máquina', async ({
  page,
  request,
}, info) => {
  const { cliente, agentes } = await clienteComDuasMaquinasOnline(page, request, info);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Máquinas' }).click();
  await page
    .getByRole('link', { name: new RegExp(agentes[1]!.nome) })
    .first()
    .click();
  await page.getByRole('tab', { name: 'Ações' }).click();
  await page.getByRole('button', { name: 'Trocar o papel de parede' }).click();
  const janela = page.getByRole('dialog', { name: /Trocar o papel de parede/ });
  await expect(janela.getByText(new RegExp(`da máquina ${agentes[1]!.nome}`))).toBeVisible();
  await janela
    .getByLabel('Imagem do papel de parede')
    .setInputFiles({ name: 'papel.png', mimeType: 'image/png', buffer: PNG });
  await janela.getByRole('button', { name: 'Aplicar' }).click();
  await expect(janela.getByText(/Pedido enviado/)).toBeVisible();
  await agenteResponde(request, agentes[1]!, { resultado: 'concluida', codigo: 'trocado' });
});
