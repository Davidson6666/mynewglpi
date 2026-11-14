import { describe, expect, it } from 'vitest';
import { avisosDeRede, primeiroIpv4, type EquipamentoDaRede, type MaquinaDaRede } from './rede.js';

const U1 = 'unidade-1';
const U2 = 'unidade-2';
const maq = (id: string, ip: string | null, unidadeId = U1, temAgente = true): MaquinaDaRede => ({
  id,
  nome: id.toUpperCase(),
  unidadeId,
  ip,
  temAgente,
});
const equip = (
  id: string,
  ipAcesso: string | null,
  unidadeId: string | null = U1,
): EquipamentoDaRede => ({
  id,
  nome: `Equip ${id}`,
  unidadeId,
  ipAcesso,
});
const tipos = (m: MaquinaDaRede[], e: EquipamentoDaRede[] = []) =>
  avisosDeRede(m, e).map((a) => a.tipo);

describe('o primeiro IPv4 de um texto', () => {
  it('acha o IP no meio do texto e ignora o que não é IP', () => {
    expect(primeiroIpv4('192.168.0.1')).toBe('192.168.0.1');
    expect(primeiroIpv4('http://192.168.1.254:8080 (admin)')).toBe('192.168.1.254');
    expect(primeiroIpv4('999.1.1.1 e depois 10.0.0.5')).toBe('10.0.0.5');
    expect(primeiroIpv4('sem ip aqui')).toBeNull();
    expect(primeiroIpv4(null)).toBeNull();
  });
});

describe('avisos de rede', () => {
  it('uma unidade limpa não tem aviso nenhum', () => {
    expect(
      tipos(
        [maq('a', '192.168.0.10'), maq('b', '192.168.0.11'), maq('c', '192.168.0.12')],
        [equip('r', '192.168.0.1')],
      ),
    ).toEqual([]);
  });

  it('ip_repetido: o mesmo IP principal em duas máquinas da MESMA unidade, dizendo quais', () => {
    const r = avisosDeRede(
      [maq('a', '192.168.0.10'), maq('b', '192.168.0.10'), maq('c', '192.168.0.11')],
      [],
    );
    expect(r.map((x) => x.tipo)).toEqual(['ip_repetido']);
    expect(r[0]?.itens).toHaveLength(1);
    expect(r[0]?.itens[0]).toMatchObject({ maquinaIds: ['a', 'b'] });
    expect(r[0]?.itens[0]?.texto).toContain('192.168.0.10');
    expect(r[0]?.itens[0]?.texto).toContain('A');
  });

  it('o mesmo IP em unidades diferentes é normal (cada uma tem a sua rede): sem aviso', () => {
    expect(tipos([maq('a', '192.168.0.10', U1), maq('b', '192.168.0.10', U2)])).toEqual([]);
  });

  it('ip_igual_a_equipamento: IP da máquina igual ao do equipamento da mesma unidade (acha o IP dentro do texto)', () => {
    const r = avisosDeRede([maq('a', '192.168.0.1')], [equip('r', '192.168.0.1 (admin)')]);
    expect(r.map((x) => x.tipo)).toEqual(['ip_igual_a_equipamento']);
    expect(r[0]?.itens[0]).toMatchObject({ maquinaIds: ['a'], equipamentoIds: ['r'] });
  });

  it('equipamento sem unidade ou de outra unidade não conta para esse aviso', () => {
    expect(tipos([maq('a', '192.168.0.1')], [equip('r', '192.168.0.1', null)])).toEqual([]);
    expect(tipos([maq('a', '192.168.0.1')], [equip('r', '192.168.0.1', U2)])).toEqual([]);
  });

  it('sem_ip: só máquina com agente e sem IP; sem agente fica de fora', () => {
    const r = avisosDeRede(
      [maq('a', null), maq('b', null, U1, false), maq('c', '192.168.0.9')],
      [],
    );
    expect(r.map((x) => x.tipo)).toEqual(['sem_ip']);
    expect(r[0]?.itens.map((i) => i.maquinaIds)).toEqual([['a']]);
  });

  it('fora_da_faixa: pelo menos 3 máquinas com IP e a faixa mais comum com 60% ou mais', () => {
    const base = [maq('a', '192.168.0.10'), maq('b', '192.168.0.11'), maq('c', '192.168.0.12')];
    const r = avisosDeRede([...base, maq('d', '192.168.5.20')], []);
    expect(r.map((x) => x.tipo)).toEqual(['fora_da_faixa']);
    expect(r[0]?.itens[0]).toMatchObject({ maquinaIds: ['d'] });
    expect(r[0]?.itens[0]?.texto).toContain('192.168.0.');
  });

  it('fora_da_faixa não dispara com poucas máquinas nem sem uma faixa clara', () => {
    expect(tipos([maq('a', '192.168.0.10'), maq('b', '192.168.5.10')])).toEqual([]);
    // 2 de 4 (50%) em cada faixa: nenhuma domina.
    expect(
      tipos([
        maq('a', '192.168.0.10'),
        maq('b', '192.168.0.11'),
        maq('c', '10.0.0.5'),
        maq('d', '10.0.0.6'),
      ]),
    ).toEqual([]);
  });

  it('fora_da_faixa: IP 169.254 (sem DHCP) conta como fora da faixa, mas nunca vira a faixa da unidade', () => {
    const base = [maq('a', '192.168.0.10'), maq('b', '192.168.0.11'), maq('c', '192.168.0.12')];
    const r = avisosDeRede([...base, maq('d', '169.254.7.7')], []);
    expect(r.map((x) => x.tipo)).toEqual(['fora_da_faixa']);
    expect(r[0]?.itens[0]).toMatchObject({ maquinaIds: ['d'] });
  });

  it('cada unidade é avaliada sozinha (a faixa de uma não é a faixa da outra)', () => {
    const u1 = [maq('a', '192.168.0.10'), maq('b', '192.168.0.11'), maq('c', '192.168.0.12')];
    const u2 = [maq('x', '10.1.1.10', U2), maq('y', '10.1.1.11', U2), maq('z', '10.1.1.12', U2)];
    expect(tipos([...u1, ...u2])).toEqual([]);
  });

  it('IP que não é IPv4 válido é tratado como sem IP de comparação (não quebra)', () => {
    expect(() => avisosDeRede([maq('a', 'abc'), maq('b', '300.1.1.1')], [])).not.toThrow();
  });

  it('os avisos saem sempre na mesma ordem', () => {
    const r = avisosDeRede(
      [
        maq('a', '192.168.0.1'),
        maq('b', '192.168.0.1'),
        maq('c', null),
        maq('d', '192.168.0.4'),
        maq('e', '192.168.0.5'),
        maq('f', '172.16.0.9'),
      ],
      [equip('r', '192.168.0.4')],
    );
    expect(r.map((x) => x.tipo)).toEqual([
      'ip_repetido',
      'ip_igual_a_equipamento',
      'sem_ip',
      'fora_da_faixa',
    ]);
  });
});
