// The upgrade quotes over the API (2026-11-05; docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md): a draft is born from the
// score suggestions of the chosen machines, the team edits items and prices, the status moves on, editing stops once it leaves the
// draft, and the PDF for the customer never carries internal data of the machines. Every step goes to the audit.
import type { Inventario, Orcamento, OrcamentoResumo } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { orcamentoParaPdf } from '../src/orcamentos/pdf.js';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
import {
  criarAppTeste,
  get,
  ORIGEM,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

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

const GB = 1024 ** 3;
type Cliente = Awaited<ReturnType<typeof criarCliente>>;
type Maquina = Awaited<ReturnType<typeof criarMaquina>>;
let cliente: Cliente;
let gestor: Cookies;
let fraca: Maquina;
let boa: Maquina;

const inventarioFraco = (): Inventario =>
  inventarioExemplo({
    sistema: {
      nome: 'Microsoft Windows 10 Pro',
      versao: '22H2',
      build: '19045',
      arquitetura: 'x64',
    },
    hardware: {
      processador: { modelo: 'Intel Core i3-4160', nucleos: 2 },
      memoriaTotalBytes: 4 * GB,
      discos: [
        {
          nome: 'C:',
          tipo: 'hdd',
          tamanhoBytes: 500 * GB,
          livreBytes: 30 * GB,
          numeroSerie: 'DISCO-SN-001',
        },
      ],
    },
  } as Partial<Inventario>);

async function comInventario(nome: string, impressao: string, dados: Inventario) {
  const m = await criarMaquina(cliente, {
    nome,
    ipInterno: '192.168.1.25',
    serial: `SN-INTERNO-${nome}`,
  });
  const a = new AgenteFalso(t.app, impressao);
  await a.registrarOuFalhar(await gerarCodigo(t.app, gestor, m.id));
  expect((await a.inventario(dados)).statusCode).toBeLessThan(300);
  return m;
}

const enviar = (cookies: Cookies, method: 'POST' | 'PUT', url: string, payload: object = {}) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });
const auditorias = async (acao: string) =>
  (await owner.pool.query('select * from auditoria where acao = $1', [acao])).rows;

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  fraca = await comInventario('PC-FRACA', 'b'.repeat(64), inventarioFraco());
  boa = await comInventario('PC-BOA', 'c'.repeat(64), inventarioExemplo());
});

async function novo(maquinaIds: string[] = [fraca.id, boa.id]) {
  const r = await enviar(gestor, 'POST', '/api/orcamentos', { clienteId: cliente.id, maquinaIds });
  expect(r.statusCode, r.body).toBe(201);
  return r.json<{ id: string }>().id;
}
const ler = async (id: string) =>
  (await get(t.app, `/api/orcamentos/${id}`, gestor)).json<Orcamento>();

describe('criar', () => {
  it('nasce rascunho, número 1, com um item por sugestão da nota de cada máquina e total zero', async () => {
    const id = await novo();
    const o = await ler(id);
    expect(o).toMatchObject({
      numero: 1,
      status: 'rascunho',
      totalCentavos: 0,
      clienteId: cliente.id,
    });
    expect(o.itens).toHaveLength(5); // the weak machine: Windows 10, 4 GB, HD, little free space, a 4th generation processor; the good one: nothing
    expect(o.itens.every((i) => i.maquinaId === fraca.id && i.maquinaNome === 'PC-FRACA')).toBe(
      true,
    );
    expect(o.itens.map((i) => i.descricao).join(' ')).toMatch(/SSD/);
    expect(await auditorias('orcamento_criado')).toHaveLength(1);
    const lista = (await get(t.app, `/api/clientes/${cliente.id}/orcamentos`, gestor)).json<
      OrcamentoResumo[]
    >();
    expect(lista).toEqual([
      expect.objectContaining({ id, numero: 1, status: 'rascunho', quantidadeItens: 5 }),
    ]);
  });

  it('máquina de outro cliente não entra e nada é criado', async () => {
    const outro = await criarCliente('Hospital B');
    const m = await criarMaquina(outro, { nome: 'PC-B' });
    const r = await enviar(gestor, 'POST', '/api/orcamentos', {
      clienteId: cliente.id,
      maquinaIds: [fraca.id, m.id],
    });
    expect(r.statusCode).toBe(400);
    expect((await owner.pool.query('select 1 from orcamentos')).rowCount).toBe(0);
  });
});

describe('editar e mudar o status', () => {
  it('troca os itens, calcula o total em centavos e a validade', async () => {
    const id = await novo();
    const r = await enviar(gestor, 'PUT', `/api/orcamentos/${id}`, {
      observacoes: 'Peças com garantia de 1 ano.',
      validadeDias: 30,
      itens: [
        {
          maquinaId: fraca.id,
          descricao: 'SSD 240 GB',
          quantidade: 1,
          valorUnitarioCentavos: 19990,
        },
        {
          maquinaId: fraca.id,
          descricao: 'Memória 8 GB DDR3',
          quantidade: 2,
          valorUnitarioCentavos: 12000,
        },
        { maquinaId: null, descricao: 'Mão de obra', quantidade: 1, valorUnitarioCentavos: 8000 },
      ],
    });
    expect(r.statusCode, r.body).toBe(200);
    const o = await ler(id);
    expect(o.totalCentavos).toBe(19990 + 24000 + 8000);
    expect(o.itens.map((i) => i.descricao)).toEqual([
      'SSD 240 GB',
      'Memória 8 GB DDR3',
      'Mão de obra',
    ]);
    expect(o.observacoes).toBe('Peças com garantia de 1 ano.');
    const dias = Math.round((Date.parse(o.validadeAte) - Date.now()) / 86_400_000);
    expect(dias).toBeGreaterThanOrEqual(29);
    expect(dias).toBeLessThanOrEqual(30);
    expect(await auditorias('orcamento_alterado')).toHaveLength(1);
  });

  it('item com máquina de outro cliente é recusado', async () => {
    const id = await novo();
    const outro = await criarCliente('Hospital B');
    const m = await criarMaquina(outro, { nome: 'PC-B' });
    const r = await enviar(gestor, 'PUT', `/api/orcamentos/${id}`, {
      itens: [{ maquinaId: m.id, descricao: 'SSD', quantidade: 1, valorUnitarioCentavos: 1 }],
    });
    expect(r.statusCode).toBe(400);
    expect((await ler(id)).itens).toHaveLength(5);
  });

  it('enviado ao cliente: não edita mais, mas o status segue', async () => {
    const id = await novo();
    expect(
      (await enviar(gestor, 'POST', `/api/orcamentos/${id}/status`, { status: 'enviado' }))
        .statusCode,
    ).toBe(200);
    const r = await enviar(gestor, 'PUT', `/api/orcamentos/${id}`, { itens: [] });
    expect(r.statusCode).toBe(409);
    expect(r.json<{ mensagem: string }>().mensagem).toMatch(/rascunho/);
    expect(
      (await enviar(gestor, 'POST', `/api/orcamentos/${id}/status`, { status: 'aprovado' }))
        .statusCode,
    ).toBe(200);
    expect((await ler(id)).status).toBe('aprovado');
    expect(await auditorias('orcamento_status_alterado')).toHaveLength(2);
  });
});

describe('o PDF', () => {
  it('sai como anexo PDF e fica na auditoria', async () => {
    const id = await novo();
    const r = await get(t.app, `/api/orcamentos/${id}/pdf`, gestor);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers['content-disposition']).toMatch(
      /^attachment; filename="orcamento-1-[A-Za-z0-9._-]+\.pdf"$/,
    );
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    expect(await auditorias('orcamento_pdf_gerado')).toHaveLength(1);
  });

  it('nunca leva IP, usuário, ID do AnyDesk ou serial das máquinas', async () => {
    const id = await novo();
    const pdf = (await orcamentoParaPdf(await ler(id), { comprimir: false })).toString('latin1');
    for (const interno of [
      '192.168.1.25',
      '123456789',
      'SN-EXEMPLO-001',
      'SN-INTERNO',
      'DISCO-SN-001',
      'AA:BB:CC',
    ])
      expect(pdf, interno).not.toContain(interno);
  });

  it('muitos itens com textos longos: o PDF tem mais de uma página e não quebra', async () => {
    const id = await novo();
    const itens = Array.from({ length: 80 }, (_, i) => ({
      maquinaId: fraca.id,
      descricao: `Item ${i + 1}: ${'troca de peça com descrição longa '.repeat(8)}`.slice(0, 300),
      quantidade: 1,
      valorUnitarioCentavos: 1000 + i,
    }));
    expect((await enviar(gestor, 'PUT', `/api/orcamentos/${id}`, { itens })).statusCode).toBe(200);
    const pdf = (await orcamentoParaPdf(await ler(id), { comprimir: false })).toString('latin1');
    expect((pdf.match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });
});

describe('quem pode', () => {
  it('técnico fora da carteira e cliente do portal não chegam ao orçamento, nem ao PDF', async () => {
    const id = await novo();
    const outro = await criarCliente('Hospital B');
    const tecnicoDeOutro = (
      await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [outro.id] })
    ).cookies;
    const portal = (
      await usuarioLogado(t.app, { perfis: ['cliente'], tipo: 'cliente', clientes: [cliente.id] })
    ).cookies;
    for (const c of [tecnicoDeOutro, portal]) {
      expect((await get(t.app, `/api/orcamentos/${id}`, c)).statusCode).toBeGreaterThanOrEqual(400);
      expect((await get(t.app, `/api/orcamentos/${id}/pdf`, c)).statusCode).toBeGreaterThanOrEqual(
        400,
      );
      expect(
        (await enviar(c, 'POST', `/api/orcamentos/${id}/status`, { status: 'aprovado' }))
          .statusCode,
      ).toBeGreaterThanOrEqual(400);
    }
    expect(await auditorias('orcamento_pdf_gerado')).toHaveLength(0);
    expect((await ler(id)).status).toBe('rascunho');
  });

  it('técnico da carteira faz orçamento', async () => {
    const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] }))
      .cookies;
    const r = await enviar(tecnico, 'POST', '/api/orcamentos', {
      clienteId: cliente.id,
      maquinaIds: [fraca.id],
    });
    expect(r.statusCode, r.body).toBe(201);
  });
});
