// The network map of a customer (David, 2026-11-14; docs/superpowers/specs/2026-11-14-mapa-de-rede-design.md): units, sectors, machines with
// their IP and the network equipment of the sheet, and the warnings. Team only, inside the portfolio.
import type { RedeDoCliente } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import {
  criarCliente,
  criarMaquina,
  criarSetor,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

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

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let gestor: Cookies;
let tecnicoA: Cookies;
let tecnicoB: Cookies;
let portal: Cookies;
let contador = 0;

const rede = (id: string, cookies: Cookies) => get(t.app, `/api/clientes/${id}/rede`, cookies);

async function equipamento(
  cliente: Cliente,
  tipo: string,
  nome: string,
  ip: string | null,
  unidadeId: string | null,
  setorId: string | null = null,
) {
  await owner.pool.query(
    `insert into ficha_ativos (cliente_id, tipo, nome, ip_acesso, unidade_id, setor_id, posicao) values ($1, $2, $3, $4, $5, $6, 0)`,
    [cliente.id, tipo, nome, ip, unidadeId, setorId],
  );
}

/** A machine with an agent that reported `conexao` in its inventory. */
async function maquinaComAgente(
  cliente: Cliente,
  nome: string,
  ip: string | null,
  conexao: 'cabo' | 'wifi',
  extra: Record<string, unknown> = {},
) {
  const m = await criarMaquina(cliente, { nome, ...extra });
  contador += 1;
  const agente = new AgenteFalso(t.app, contador.toString(16).padStart(64, '0'));
  await agente.registrarOuFalhar(await gerarCodigo(t.app, gestor, m.id));
  const base = inventarioExemplo();
  const r = await agente.inventario({
    ...base,
    maquina: { ...base.maquina, nome, numeroSerie: `SN-${contador}` },
    rede: { ...base.rede, conexao, ipv4: ip ? [ip] : [] },
  });
  expect(r.statusCode, r.body).toBe(200);
  // The inventory writes the IP into the record itself; keep the IP of the test exact.
  await owner.pool.query(`update maquinas set ip_interno = $1 where id = $2`, [ip, m.id]);
  return m;
}

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnicoA = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  tecnicoB = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] })).cookies;
  portal = (
    await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    })
  ).cookies;
});

describe('a lista de rede de um cliente', () => {
  it('organiza por unidade e setor, com máquinas, equipamentos, "sem setor" e "sem local"', async () => {
    const recepcao = await criarSetor(a, 'Recepção');
    const filial = (
      await owner.pool.query<{ id: string }>(
        `insert into unidades (cliente_id, nome) values ($1, 'Filial') returning id`,
        [a.id],
      )
    ).rows[0]!.id;
    const m1 = await maquinaComAgente(a, 'PC-RECEP-1', '192.168.0.10', 'cabo', {
      setorId: recepcao.id,
    });
    const m2 = await maquinaComAgente(a, 'PC-SOLTO', '192.168.0.11', 'wifi'); // no sector
    const m3 = await maquinaComAgente(a, 'PC-FILIAL', '10.1.1.5', 'cabo', { unidadeId: filial });
    await equipamento(a, 'switch', 'Switch do rack', '192.168.0.2', a.unidadeId, recepcao.id);
    await equipamento(a, 'roteador', 'Roteador geral', '192.168.0.1', a.unidadeId); // unit, no sector
    await equipamento(a, 'access_point', 'AP do corredor', null, null); // no place at all
    const r = await rede(a.id, gestor);
    expect(r.statusCode, r.body).toBe(200);
    const dados = r.json<RedeDoCliente>();

    const matriz = dados.unidades.find((u) => u.id === a.unidadeId)!;
    expect(matriz.setores.map((s) => s.nome)).toEqual(['Sem setor', 'Recepção']);
    const semSetor = matriz.setores[0]!;
    expect(semSetor.id).toBeNull();
    expect(semSetor.maquinas.map((m) => m.id)).toEqual([m2.id]);
    expect(semSetor.equipamentos.map((e) => e.nome)).toEqual(['Roteador geral']);
    const rec = matriz.setores[1]!;
    expect(rec.maquinas).toMatchObject([
      {
        id: m1.id,
        nome: 'PC-RECEP-1',
        ip: '192.168.0.10',
        conexao: 'cabo',
        statusAgente: 'com_agente',
      },
    ]);
    expect(rec.equipamentos).toMatchObject([
      { nome: 'Switch do rack', tipo: 'switch', ipAcesso: '192.168.0.2' },
    ]);

    const daFilial = dados.unidades.find((u) => u.id === filial)!;
    expect(daFilial.setores).toHaveLength(1);
    expect(daFilial.setores[0]?.maquinas.map((m) => m.id)).toEqual([m3.id]);
    expect(dados.semLocal.map((e) => e.nome)).toEqual(['AP do corredor']);
  });

  it('só máquinas ativas e aprovadas entram; desativada e pendente ficam de fora', async () => {
    await maquinaComAgente(a, 'PC-OK', '192.168.0.10', 'cabo');
    await criarMaquina(a, { nome: 'PC-DESATIVADA', ativo: false, ipInterno: '192.168.0.99' });
    await criarMaquina(a, {
      nome: 'PC-PENDENTE',
      pendenteAprovacao: true,
      ipInterno: '192.168.0.98',
    });
    const dados = (await rede(a.id, gestor)).json<RedeDoCliente>();
    const nomes = dados.unidades.flatMap((u) =>
      u.setores.flatMap((s) => s.maquinas.map((m) => m.nome)),
    );
    expect(nomes).toEqual(['PC-OK']);
  });

  it('os avisos saem da regra compartilhada: IP repetido e IP igual ao do equipamento', async () => {
    await maquinaComAgente(a, 'PC-1', '192.168.0.10', 'cabo');
    await maquinaComAgente(a, 'PC-2', '192.168.0.10', 'cabo');
    await maquinaComAgente(a, 'PC-3', '192.168.0.1', 'wifi');
    await equipamento(a, 'roteador', 'Roteador', '192.168.0.1 (admin)', a.unidadeId);
    const { avisos } = (await rede(a.id, gestor)).json<RedeDoCliente>();
    expect(avisos.map((x) => x.tipo)).toEqual(['ip_repetido', 'ip_igual_a_equipamento']);
    expect(avisos[0]?.itens[0]?.texto).toContain('192.168.0.10');
  });

  it('um cliente sem nada devolve a unidade vazia e nenhum aviso', async () => {
    const dados = (await rede(b.id, gestor)).json<RedeDoCliente>();
    expect(dados.avisos).toEqual([]);
    expect(dados.semLocal).toEqual([]);
    expect(dados.unidades.flatMap((u) => u.setores)).toEqual([]);
  });
});

describe('quem enxerga a rede', () => {
  it('o técnico da carteira vê; o de outra carteira, o portal do cliente e quem não entrou não', async () => {
    await maquinaComAgente(a, 'PC-1', '192.168.0.10', 'cabo');
    expect((await rede(a.id, tecnicoA)).statusCode).toBe(200);
    expect((await rede(a.id, tecnicoB)).statusCode).toBe(404);
    expect((await rede(a.id, portal)).statusCode).toBe(404);
    expect((await rede(a.id, {})).statusCode).toBe(401);
  });

  it('o equipamento de um cliente nunca aparece na rede de outro', async () => {
    await equipamento(a, 'switch', 'Switch secreto do A', '192.168.0.2', a.unidadeId);
    const doB = (await rede(b.id, gestor)).body;
    expect(doB).not.toContain('Switch secreto do A');
  });
});
