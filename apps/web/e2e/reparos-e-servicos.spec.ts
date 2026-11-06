// Repairs, service control and uninstall in a real browser (2026-11-05): the Ações tab shows the repair cards (and not the actions that
// need a target); the services list of the agent tab has Parar / Iniciar / Reiniciar (never on a protected service) and the program
// list has Desinstalar with a typed confirmation (never on the agent, the remote access or the antivirus); the batch bar carries the
// repairs. A FAKE agent (plain HTTP, like the Go one) picks the action up and reports. Both projects (celular and desktop).
import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

function inventario(nome: string) {
  return {
    agente: { versao: '0.19.0', segundosAtivo: 60 },
    maquina: { nome, fabricante: 'Dell Inc.', modelo: 'OptiPlex 7090', numeroSerie: null },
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
          numeroSerie: null,
        },
      ],
    },
    rede: { macPrincipal: 'AA:BB:CC:DD:EE:77', ipv4: ['192.168.77.30'] },
    software: [
      { nome: 'Adobe Reader', versao: '24.1', editor: 'Adobe' },
      { nome: 'AnyDesk', versao: '9.0', editor: 'philandro' },
      { nome: 'Microsoft Defender', versao: '4.18', editor: 'Microsoft' },
      { nome: 'Avast Free Antivirus', versao: '24.9', editor: 'Gen Digital' },
    ],
    servicos: [
      { nome: 'Spooler', estado: 'rodando' },
      { nome: 'Fax', estado: 'parado' },
      { nome: 'RpcSs', estado: 'rodando' },
      { nome: 'AnyDesk', estado: 'rodando' },
    ],
    anydesk: { id: null },
  };
}

async function maquinaOnline(
  page: Page,
  request: APIRequestContext,
  nome: string,
  clienteId: string,
) {
  await page.goto(`/clientes/${clienteId}`);
  await page.getByRole('tab', { name: 'Implantação' }).click();
  await page.getByRole('button', { name: 'Gerar código de implantação' }).click();
  await page
    .getByRole('dialog', { name: 'Gerar código de implantação' })
    .getByRole('button', { name: 'Gerar código' })
    .click();
  const dialogo = page.getByRole('dialog', { name: 'Código de implantação', exact: true });
  const codigo = (await dialogo.getByText(/^IMPL(-[A-HJ-KM-NP-Z2-9]{4}){4}$/).textContent()) ?? '';
  await dialogo.getByRole('button', { name: 'Fechar' }).last().click();
  const impressao = randomBytes(32).toString('hex');
  const r = await request.post('/api/agente/implantar', {
    data: { codigo, nome, impressao, versao: '0.19.0' },
  });
  expect(r.status()).toBe(201);
  const { token } = (await r.json()) as { token: string };
  const headers = { authorization: `Bearer ${token}`, 'x-agente-impressao': impressao };
  const enviado = await request.post('/api/agente/inventario', {
    headers,
    data: {
      chaveEnvio: crypto.randomUUID(),
      coletadoEm: new Date().toISOString(),
      dados: inventario(nome),
    },
  });
  expect(enviado.status()).toBe(200);
  expect(
    (await request.post('/api/agente/batimento', { headers, data: { versao: '0.19.0' } })).status(),
  ).toBe(200);
  await page.goto(`/clientes/${clienteId}`);
  await page.getByRole('button', { name: `Aprovar a máquina ${nome}` }).click();
  await expect(page.getByRole('link', { name: new RegExp(nome) })).toBeVisible();
  return headers;
}

async function ligarAsAcoes(page: Page, clienteId: string) {
  await page.goto(`/clientes/${clienteId}`);
  await page.getByRole('tab', { name: 'Implantação' }).click();
  const ligar = page.getByRole('button', { name: 'Ligar as ações remotas' });
  if (await ligar.isVisible()) {
    await ligar.click();
    await page
      .getByRole('dialog', { name: 'Ligar as ações remotas?' })
      .getByRole('button', { name: 'Já avisei o cliente, ligar' })
      .click();
  }
  await expect(page.getByRole('button', { name: 'Desligar as ações remotas' })).toBeVisible();
}

test('serviços e programas: parar, desinstalar com confirmação digitada, e o que nunca tem botão', async ({
  page,
  request,
}, info) => {
  const nome = `PC-REPARO-${info.project.name}-${Date.now().toString(36)}`;
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Reparos');
  const headers = await maquinaOnline(page, request, nome, cliente.id);
  await ligarAsAcoes(page, cliente.id);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('link', { name: new RegExp(nome) }).click();
  const idDaMaquina = page.url().split('/maquinas/')[1] ?? '';

  // The Ações tab has the repair cards; what needs a target lives in the lists.
  await page.getByRole('tab', { name: 'Ações' }).click();
  for (const rotulo of [
    'Correção rápida (limpeza e DNS)',
    'Correção profunda (reparar o Windows)',
    'Redefinir a rede do Windows',
    'Buscar atualizações do Windows',
    'Medir a temperatura do processador',
  ]) {
    await expect(page.getByRole('button', { name: rotulo })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Parar um serviço' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Desinstalar um programa' })).toHaveCount(0);
  await semRolagemHorizontal(page);

  // The services list of the agent tab.
  await page.getByRole('tab', { name: 'Agente' }).click();
  await page.getByRole('button', { name: 'Ver inventário' }).click();
  await expect(page.getByRole('button', { name: 'Parar o serviço Spooler' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reiniciar o serviço Spooler' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Iniciar o serviço Fax' })).toBeVisible();
  // An essential service and the remote access never get a button.
  await expect(page.getByRole('button', { name: /o serviço RpcSs$/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /o serviço AnyDesk$/ })).toHaveCount(0);
  await semRolagemHorizontal(page);

  await page.getByRole('button', { name: 'Parar o serviço Spooler' }).click();
  const parar = page.getByRole('dialog', { name: 'Parar o serviço Spooler?' });
  await expect(parar.getByText(/como no gerenciador de tarefas/)).toBeVisible();
  await semRolagemHorizontal(page);
  await parar.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText(/Pedido enviado: parar o serviço Spooler/)).toBeVisible();

  // The fake agent receives the code AND the target, nothing else, and reports.
  const recebida = (await (
    await request.get('/api/agente/acoes?espera=0', { headers })
  ).json()) as { acoes: { id: string; acao: string; alvo?: string }[] };
  expect(recebida.acoes).toHaveLength(1);
  expect(recebida.acoes[0]).toMatchObject({ acao: 'servico_parar', alvo: 'Spooler' });
  const relato = await request.post(`/api/agente/acoes/${recebida.acoes[0]?.id}/resultado`, {
    headers,
    data: { resultado: 'concluida', codigo: 'ok' },
  });
  expect(relato.status()).toBe(200);

  // Programs: no button on the agent, the remote access or the protection of Windows itself; a third-party antivirus has one (David,
  // 2026-11-06). The confirmation is a sentence, not the name of the program.
  await expect(page.getByRole('button', { name: 'Desinstalar Adobe Reader' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Desinstalar Avast Free Antivirus' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /^Desinstalar AnyDesk/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Desinstalar Microsoft Defender/ })).toHaveCount(
    0,
  );
  await page.getByRole('button', { name: 'Desinstalar Adobe Reader' }).click();
  const desinstalar = page.getByRole('dialog', { name: 'Desinstalar Adobe Reader?' });
  await expect(desinstalar.getByText(/Não dá para desfazer/)).toBeVisible();
  const confirmar = desinstalar.getByRole('button', { name: 'Desinstalar' });
  const frase = desinstalar.getByLabel('Digite "sim quero desinstalar" para confirmar');
  await expect(confirmar).toBeDisabled();
  await frase.fill('sim');
  await expect(confirmar).toBeDisabled();
  // The name of the program is NOT the confirmation any more.
  await frase.fill('Adobe Reader');
  await expect(confirmar).toBeDisabled();
  await frase.fill('  Sim  QUERO desinstalar ');
  await expect(confirmar).toBeEnabled();
  await semRolagemHorizontal(page);
  await confirmar.click();
  await expect(page.getByText(/Pedido enviado: desinstalar Adobe Reader/)).toBeVisible();

  // The history of the machine names the service and the program.
  await page.goto(`/maquinas/${idDaMaquina}`);
  await page.getByRole('tab', { name: 'Ações' }).click();
  const historico = page.getByRole('region', { name: 'Histórico de ações' });
  await expect(historico.getByText(/Parar um serviço · Spooler/)).toBeVisible();
  await expect(historico.getByText('Concluída')).toBeVisible();
  await expect(historico.getByText(/Desinstalar um programa · Adobe Reader/)).toBeVisible();
  await semRolagemHorizontal(page);
  await page.screenshot({
    path: `test-results/reparos-${info.project.name}.png`,
    fullPage: true,
  });
});

test('a barra do lote leva as correções, a busca de atualizações e a temperatura', async ({
  page,
  request,
}, info) => {
  const nome = `PC-LOTE-REP-${info.project.name}-${Date.now().toString(36)}`;
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Lote reparos');
  const headers = await maquinaOnline(page, request, nome, cliente.id);
  await ligarAsAcoes(page, cliente.id);

  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('checkbox', { name: `Marcar ${nome}` }).check();
  const barra = page.getByRole('region', { name: 'Ações nas máquinas marcadas' });
  for (const rotulo of [
    'Gerar arquivo msinfo32',
    'Correção rápida',
    'Correção profunda',
    'Buscar atualizações',
    'Medir temperatura',
  ]) {
    await expect(barra.getByRole('button', { name: rotulo })).toBeVisible();
  }
  // Never in a batch: a restart, a network reset, a service, an uninstall.
  await expect(
    barra.getByRole('button', { name: /Reiniciar|Redefinir|Parar|Desinstalar/ }),
  ).toHaveCount(0);
  await semRolagemHorizontal(page);

  await barra.getByRole('button', { name: 'Correção profunda' }).click();
  const confirmar = page.getByRole('dialog', {
    name: /Correção profunda \(reparar o Windows\) em 1 máquina\?/,
  });
  await expect(confirmar.getByText(/Pode levar até 1 hora/)).toBeVisible();
  await semRolagemHorizontal(page);
  await confirmar.getByRole('button', { name: 'Pedir para 1 máquina' }).click();
  const resultado = page.getByRole('dialog', {
    name: /Correção profunda \(reparar o Windows\): resultado do pedido/,
  });
  await expect(resultado.getByText(/1 máquina recebeu o pedido/)).toBeVisible();
  await resultado.getByRole('button', { name: 'Fechar' }).last().click();

  const recebida = (await (
    await request.get('/api/agente/acoes?espera=0', { headers })
  ).json()) as { acoes: { id: string; acao: string; alvo?: string }[] };
  expect(recebida.acoes).toHaveLength(1);
  expect(recebida.acoes[0]?.acao).toBe('correcao_profunda');
  expect(recebida.acoes[0]?.alvo).toBeUndefined();
});

test('a temperatura que falha mostra o código do Windows, e a que não existe diz sem informação', async ({
  page,
  request,
}, info) => {
  const nome = `PC-TEMP-${info.project.name}-${Date.now().toString(36)}`;
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Temperatura');
  const headers = await maquinaOnline(page, request, nome, cliente.id);
  await ligarAsAcoes(page, cliente.id);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('link', { name: new RegExp(nome) }).click();
  await page.getByRole('tab', { name: 'Ações' }).click();
  const historico = page.getByRole('region', { name: 'Histórico de ações' });

  const pedirETerminar = async (resultado: object) => {
    // The button stays disabled until the screen sees the previous action finish.
    await expect(
      page.getByRole('button', { name: 'Medir a temperatura do processador' }),
    ).toBeEnabled({
      timeout: 15_000,
    });
    await page.getByRole('button', { name: 'Medir a temperatura do processador' }).click();
    await page
      .getByRole('dialog', { name: 'Medir a temperatura do processador?' })
      .getByRole('button', { name: 'Confirmar' })
      .click();
    await expect(historico.getByText('Aguardando o agente')).toBeVisible();
    const recebida = (await (
      await request.get('/api/agente/acoes?espera=0', { headers })
    ).json()) as { acoes: { id: string; acao: string }[] };
    expect(recebida.acoes[0]?.acao).toBe('medir_temperatura');
    const r = await request.post(`/api/agente/acoes/${recebida.acoes[0]?.id}/resultado`, {
      headers,
      data: resultado,
    });
    expect(r.status()).toBe(200);
  };

  await pedirETerminar({
    resultado: 'falhou',
    codigo: 'temperatura',
    numeros: { hresult: 0x80041003 },
  });
  await expect(historico.getByText(/código do Windows 0x80041003/)).toBeVisible({
    timeout: 10_000,
  });
  await semRolagemHorizontal(page);

  await pedirETerminar({ resultado: 'concluida', codigo: 'sem_informacao' });
  await expect(historico.getByText(/não informa a temperatura/)).toBeVisible({ timeout: 10_000 });
  await pedirETerminar({ resultado: 'concluida', codigo: 'ok', numeros: { temperaturaC: 54 } });
  await expect(historico.getByText('Processador a 54 °C')).toBeVisible({ timeout: 10_000 });
  await semRolagemHorizontal(page);
});

test('a busca de atualizações mostra o resultado de verdade: contagens e o nome de cada atualização', async ({
  page,
  request,
}, info) => {
  const nome = `PC-WU-${info.project.name}-${Date.now().toString(36)}`;
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Atualizações');
  const headers = await maquinaOnline(page, request, nome, cliente.id);
  await ligarAsAcoes(page, cliente.id);
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('link', { name: new RegExp(nome) }).click();
  await page.getByRole('tab', { name: 'Ações' }).click();
  const historico = page.getByRole('region', { name: 'Histórico de ações' });

  const pedirERelatar = async (resultado: object) => {
    await expect(page.getByRole('button', { name: 'Buscar atualizações do Windows' })).toBeEnabled({
      timeout: 15_000,
    });
    await page.getByRole('button', { name: 'Buscar atualizações do Windows' }).click();
    const dialogo = page.getByRole('dialog', { name: 'Buscar atualizações do Windows?' });
    await expect(dialogo.getByText(/o nome de cada uma/)).toBeVisible();
    await dialogo.getByRole('button', { name: 'Confirmar' }).click();
    await expect(historico.getByText('Aguardando o agente')).toBeVisible();
    const recebida = (await (
      await request.get('/api/agente/acoes?espera=0', { headers })
    ).json()) as { acoes: { id: string; acao: string }[] };
    expect(recebida.acoes[0]?.acao).toBe('windows_update_buscar');
    const r = await request.post(`/api/agente/acoes/${recebida.acoes[0]?.id}/resultado`, {
      headers,
      data: resultado,
    });
    expect(r.status()).toBe(200);
  };

  await pedirERelatar({
    resultado: 'concluida',
    codigo: 'com_pendentes',
    numeros: {
      pendentes: 3,
      criticas: 1,
      importantes: 1,
      drivers: 1,
      baixadas: 2,
      reinicioPendente: 1,
    },
    detalhes: [
      'Atualização cumulativa 2026-10 para Windows 11 (KB5044284)',
      'Atualização de segurança do .NET (KB5043999)',
      'Driver de vídeo ' + 'muito comprido '.repeat(8),
    ],
  });
  await expect(
    historico.getByText(
      /3 atualização\(ões\) pendente\(s\) \(1 crítica\(s\), 1 importante\(s\), 1 de driver\), 2 já baixada\(s\)/,
    ),
  ).toBeVisible({ timeout: 10_000 });
  await expect(historico.getByText(/esperando um reinício/)).toBeVisible();
  // The list is folded; opening it shows the name of each update.
  await expect(
    historico.getByText('Atualização cumulativa 2026-10 para Windows 11 (KB5044284)'),
  ).toBeHidden();
  await historico.getByText('Ver as 3 atualizações').click();
  await expect(
    historico.getByText('Atualização cumulativa 2026-10 para Windows 11 (KB5044284)'),
  ).toBeVisible();
  await expect(historico.getByText('Atualização de segurança do .NET (KB5043999)')).toBeVisible();
  await semRolagemHorizontal(page);
  await page.screenshot({ path: `test-results/busca-${info.project.name}.png`, fullPage: true });

  // Up to date, and a failure with the code of Windows.
  await pedirERelatar({
    resultado: 'concluida',
    codigo: 'em_dia',
    numeros: { pendentes: 0, reinicioPendente: 0 },
  });
  await expect(
    historico.getByText(/O Windows está em dia: nenhuma atualização pendente/),
  ).toBeVisible({ timeout: 10_000 });
  await pedirERelatar({ resultado: 'falhou', codigo: 'busca', numeros: { hresult: 0x8024402c } });
  await expect(historico.getByText(/código do Windows 0x8024402C/)).toBeVisible({
    timeout: 10_000,
  });
  await semRolagemHorizontal(page);
});
