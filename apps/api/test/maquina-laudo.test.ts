// The machine report (laudo, 2026-11-05; docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md, block 3): a PDF with the score,
// the summary of the machine, the health, the failures and the suggestions in order of importance. Team only. Same rules as the quote
// PDF: never an IP, a user, the AnyDesk ID, a MAC or a serial. Generating it goes to the audit.
import { analiseDeUpgrade, type Inventario } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { laudoParaPdf, montarLaudo } from '../src/maquinas/laudo.js';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

/** The text drawn on an uncompressed PDF page: pdfkit writes it as hex strings. */
function textoDoPdf(pdf: Buffer): string {
  return [...pdf.toString('latin1').matchAll(/<([0-9a-f]+)>/gi)]
    .map((m) => Buffer.from(m[1] ?? '', 'hex').toString('latin1'))
    .join('');
}

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({
    config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

let cliente: Awaited<ReturnType<typeof criarCliente>>;
let maquina: Awaited<ReturnType<typeof criarMaquina>>;
let gestor: Cookies;
let agente: AgenteFalso;

const auditorias = async (acao: string) =>
  (await owner.pool.query('select * from auditoria where acao = $1', [acao])).rows;

/** A machine with problems, and with every internal value that must never reach the paper. */
function inventarioComProblemas(): Inventario {
  const inv = inventarioExemplo();
  inv.sistema.nome = 'Windows 10 Pro';
  inv.hardware.memoriaTotalBytes = 4 * 1024 ** 3;
  inv.hardware.discos = [
    {
      nome: 'C:',
      tipo: 'hdd',
      tamanhoBytes: 500 * 1024 ** 3,
      livreBytes: 20 * 1024 ** 3,
      numeroSerie: 'DISCO-SN-001',
    },
  ];
  inv.saude = {
    discos: [
      {
        nome: 'Disco 0 (HD de teste)',
        falhaPrevista: true,
        temperaturaC: 48,
        horasLigado: 30000,
        desgastePercent: null,
      },
    ],
    falhas30d: { telasAzuis: 5, desligamentosInesperados: 2, errosDisco: 9, travamentos: 3 },
    windows: {
      ultimaAtualizacao: '2026-01-10',
      reinicioPendente: false,
      ativado: true,
      firewallLigado: true,
      bitlocker: 'desligado',
    },
    win11: { tpm2: false, secureBoot: true, uefi: true },
    uso: { diasLigado: 40, memoriaUsoPercent: 91, inicializacao: ['OneDrive'] },
  };
  return inv;
}

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquina = await criarMaquina(cliente, { nome: 'PC-FINANCEIRO' });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquina.id));
});

const laudo = (cookies: Cookies = gestor, id = maquina.id) =>
  get(t.app, `/api/maquinas/${id}/laudo`, cookies);

describe('o laudo em PDF', () => {
  it('sai como anexo PDF e fica na auditoria, ligado à máquina e ao cliente', async () => {
    await agente.inventario(inventarioComProblemas());
    const r = await laudo();
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers['content-disposition']).toMatch(
      /^attachment; filename="laudo-[A-Za-z0-9._-]+\.pdf"$/,
    );
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    const a = await auditorias('laudo_gerado');
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({
      entidade: 'maquinas',
      entidade_id: maquina.id,
      cliente_id: cliente.id,
    });
  });

  it('máquina sem inventário: avisa em português, sem PDF e sem auditoria', async () => {
    const r = await laudo();
    expect(r.statusCode).toBe(409);
    expect(r.json<{ mensagem: string }>().mensagem).toMatch(/inventário/i);
    expect(await auditorias('laudo_gerado')).toHaveLength(0);
  });

  it('técnico da carteira baixa; fora da carteira, e cliente do portal, não chegam ao laudo', async () => {
    await agente.inventario(inventarioComProblemas());
    const { cookies: daCarteira } = await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [cliente.id],
    });
    expect((await laudo(daCarteira)).statusCode).toBe(200);
    const antes = (await auditorias('laudo_gerado')).length;
    const { cookies: fora } = await usuarioLogado(t.app, { perfis: ['tecnico'] });
    expect((await laudo(fora)).statusCode).toBe(404);
    const { cookies: doCliente } = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      tipo: 'cliente',
      clientes: [cliente.id],
    });
    expect([403, 404]).toContain((await laudo(doCliente)).statusCode);
    expect((await get(t.app, `/api/maquinas/${maquina.id}/laudo`, undefined)).statusCode).toBe(401);
    expect(await auditorias('laudo_gerado')).toHaveLength(antes);
  });
});

describe('o que o laudo diz', () => {
  const dados = () => ({
    inv: inventarioComProblemas(),
    quando: new Date('2026-11-05T12:00:00Z'),
  });

  it('traz a nota, o resumo, a saúde e as sugestões em ordem de importância', () => {
    const { inv, quando } = dados();
    const l = montarLaudo({
      maquinaNome: 'PC-FINANCEIRO',
      clienteNome: 'Hospital A',
      inventario: inv,
      coletadoEm: quando,
      geradoEm: quando,
    });
    expect(l.nota.nota).toBeLessThan(50);
    expect(l.nota.faixa).toBe('cuidado');
    const pontos = l.nota.motivos.map((m) => m.pontos);
    expect([...pontos].sort((a, b) => b - a)).toEqual(pontos);
    expect(l.nota.motivos[0]?.codigo).toBe('disco_falhando');
    expect(l.resumo.processador).toBe('Intel Core i5-11500');
    expect(l.resumo.memoriaGb).toBe(4);
    expect(l.saude?.falhas30d?.telasAzuis).toBe(5);
  });

  it('nunca carrega IP, MAC, serial, ID do AnyDesk nem usuário', () => {
    const { inv, quando } = dados();
    const l = montarLaudo({
      maquinaNome: 'PC-FINANCEIRO',
      clienteNome: 'Hospital A',
      inventario: inv,
      coletadoEm: quando,
      geradoEm: quando,
    });
    const texto = JSON.stringify(l);
    for (const interno of [
      '192.168.1.25',
      'AA:BB:CC',
      'SN-EXEMPLO-001',
      'DISCO-SN-001',
      '123456789',
      'Google Chrome',
      'Spooler',
    ]) {
      expect(texto, interno).not.toContain(interno);
    }
  });

  it('o PDF também não leva nada disso, e tem o título e a data', async () => {
    const { inv, quando } = dados();
    const l = montarLaudo({
      maquinaNome: 'PC-FINANCEIRO',
      clienteNome: 'Hospital A',
      inventario: inv,
      coletadoEm: quando,
      geradoEm: quando,
    });
    const pdf = (await laudoParaPdf(l, { comprimir: false })).toString('latin1');
    expect(pdf.slice(0, 4)).toBe('%PDF');
    for (const interno of [
      '192.168.1.25',
      '123456789',
      'SN-EXEMPLO-001',
      'DISCO-SN-001',
      'AA:BB:CC',
    ]) {
      expect(pdf, interno).not.toContain(interno);
    }
    expect(pdf).toContain('Laudo da maquina');
  });

  it('o laudo leva a análise de upgrade: o veredito, as recomendações com o preço aproximado e o aviso de estimativa', async () => {
    const { inv, quando } = dados();
    const analise = analiseDeUpgrade(inv, {
      ssd_480gb: {
        minimoCentavos: 18000,
        medianoCentavos: 22000,
        maximoCentavos: 28000,
        lojas: 5,
        atualizadoEm: '2026-11-10T12:00:00Z',
        fonte: 'manual',
      },
    });
    const l = montarLaudo({
      maquinaNome: 'PC-FINANCEIRO',
      clienteNome: 'Hospital A',
      inventario: inv,
      coletadoEm: quando,
      geradoEm: quando,
      analise,
    });
    expect(l.analise?.veredito).toBeTruthy();
    const pdf = textoDoPdf(await laudoParaPdf(l, { comprimir: false }));
    expect(pdf).toContain('Análise de upgrade');
    expect(pdf).toContain('Valor aproximado');
    expect(pdf).toContain('estimativa');
    // what is for the technician only stays out of the paper
    expect(pdf).not.toContain('Conferir no local');
    expect(pdf).not.toContain('slots_de_memoria');
  });

  it('o resumo do laudo traz o tipo de equipamento, a placa-mãe, os slots de memória, o socket e os monitores', async () => {
    const { inv, quando } = dados();
    inv.maquina.tipoEquipamento = 'desktop';
    inv.hardware.placaMae = { fabricante: 'ASUS', modelo: 'PRIME B460M-A' };
    inv.hardware.memoriaArranjo = {
      slots: 2,
      livres: 1,
      soldada: false,
      maximoBytes: 64 * 1024 ** 3,
    };
    inv.hardware.processadorSocket = 'LGA1200';
    inv.hardware.monitores = [
      {
        fabricante: 'LGD',
        modelo: null,
        polegadas: 21.5,
        larguraPx: 1920,
        alturaPx: 1080,
        hz: 60,
        principal: true,
        codigoProduto: '04AE',
        entrada: 'analogica',
      },
    ];
    const analise = analiseDeUpgrade(inv, {});
    const l = montarLaudo({
      maquinaNome: 'PC-FINANCEIRO',
      clienteNome: 'Hospital A',
      inventario: inv,
      coletadoEm: quando,
      geradoEm: quando,
      analise,
    });
    expect(l.resumo).toMatchObject({
      tipo: 'Desktop',
      placaMae: 'ASUS PRIME B460M-A',
      socket: 'LGA1200',
    });
    expect(l.resumo.memoriaDetalhe).toMatch(/2 slots, 1 livre.*64 GB/);
    expect(l.resumo.monitores[0]).toMatch(/LGD.*04AE.*21,5.*1920 x 1080.*VGA/);
    const pdf = textoDoPdf(await laudoParaPdf(l, { comprimir: false }));
    for (const t of [
      'Tipo: Desktop',
      'Placa-mãe: ASUS PRIME B460M-A',
      'Socket do processador: LGA1200',
      '2 slots, 1 livre',
      '04AE',
    ]) {
      expect(pdf, t).toContain(t);
    }
  });

  it('sem análise (máquina sem dados suficientes) o laudo sai igual ao de antes, sem a seção', async () => {
    const { inv, quando } = dados();
    const l = montarLaudo({
      maquinaNome: 'PC-FINANCEIRO',
      clienteNome: 'Hospital A',
      inventario: inv,
      coletadoEm: quando,
      geradoEm: quando,
    });
    const pdf = textoDoPdf(await laudoParaPdf(l, { comprimir: false }));
    expect(pdf).not.toContain('Análise de upgrade');
  });

  it('máquina saudável: nota 100 e sem sugestões, o laudo continua saindo', async () => {
    const inv = inventarioExemplo();
    inv.sistema.nome = 'Windows 11 Pro';
    inv.hardware.memoriaTotalBytes = 16 * 1024 ** 3;
    inv.hardware.discos = [
      {
        nome: 'C:',
        tipo: 'ssd',
        tamanhoBytes: 500 * 1024 ** 3,
        livreBytes: 300 * 1024 ** 3,
        numeroSerie: null,
      },
    ];
    inv.sistema.antivirus = { estado: 'protegido', produtos: ['Microsoft Defender'] };
    inv.hardware.bios = {
      fabricante: 'Dell',
      versao: '1',
      data: `06/15/${new Date().getFullYear() - 1}`,
    };
    const quando = new Date();
    const l = montarLaudo({
      maquinaNome: 'PC-OK',
      clienteNome: 'Hospital A',
      inventario: inv,
      coletadoEm: quando,
      geradoEm: quando,
    });
    expect(l.nota.nota).toBe(100);
    expect(l.nota.motivos).toHaveLength(0);
    expect((await laudoParaPdf(l)).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('muitas sugestões e textos longos: o PDF não quebra', async () => {
    const { inv, quando } = dados();
    const l = montarLaudo({
      maquinaNome: 'PC-' + 'X'.repeat(120),
      clienteNome: 'Cliente ' + 'Y'.repeat(200),
      inventario: inv,
      coletadoEm: quando,
      geradoEm: quando,
    });
    for (let i = 0; i < 60; i++) {
      l.nota.motivos.push({
        codigo: `x${i}`,
        pontos: 1,
        texto: 'Texto longo '.repeat(20),
        sugestao: 'Sugestão longa '.repeat(20),
        orcavel: true,
      });
    }
    const pdf = (await laudoParaPdf(l, { comprimir: false })).toString('latin1');
    expect((pdf.match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });
});
