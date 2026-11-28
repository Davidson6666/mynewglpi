// The fleet summary (docs/superpowers/specs/2026-11-28-operacao-da-frota-design.md, section 3). A small fleet whose numbers are known by hand.
import { describe, expect, it } from 'vitest';
import { resumoDaFrota, type MaquinaDaFrota } from './frota.js';

const AGORA = new Date('2026-11-28T12:00:00Z');
const antes = (ms: number) => new Date(AGORA.getTime() - ms).toISOString();
const MIN = 60_000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;

function m(id: string, cliente: 'Alfa' | 'Beta', extra: Partial<MaquinaDaFrota>): MaquinaDaFrota {
  return {
    id,
    nome: `PC-${id}`,
    clienteId: cliente === 'Alfa' ? 'cli-a' : 'cli-b',
    clienteNome: cliente,
    statusAgente: 'com_agente',
    ultimoContatoEm: antes(5 * MIN),
    versao: '0.28.3',
    ...extra,
  };
}

const FROTA: MaquinaDaFrota[] = [
  m('A1', 'Alfa', {}), // online
  m('A2', 'Alfa', { ultimoContatoEm: antes(2 * DIA) }), // stopped 2 days ago
  m('A3', 'Alfa', { ultimoContatoEm: null, versao: '0.16.1' }), // never spoke
  m('B1', 'Beta', { ultimoContatoEm: antes(8 * DIA), versao: '0.16.1' }), // stopped 8 days ago
  m('B2', 'Beta', { statusAgente: 'sem_agente', ultimoContatoEm: null, versao: null }), // no agent
  m('B3', 'Beta', { ultimoContatoEm: antes(HORA), versao: null }), // stopped 1 hour ago, version unknown
  m('B4', 'Beta', { ultimoContatoEm: antes(3 * DIA), versao: '0.16.1' }), // stopped 3 days ago
];

describe('resumoDaFrota', () => {
  const r = resumoDaFrota(FROTA, AGORA);

  it('os totais separam sem agente, online, offline e quem nunca falou', () => {
    expect(r.totais).toEqual({ maquinas: 7, semAgente: 1, comAgente: 6, online: 1, offline: 5, nuncaFalaram: 1 });
    expect(r.geradoEm).toBe(AGORA.toISOString());
  });

  it('por versão: da mais nova para a mais velha, "desconhecida" por último, percentual sobre as máquinas COM agente', () => {
    expect(r.porVersao).toEqual([
      { versao: '0.28.3', maquinas: 2, online: 1, percentual: 33.3 },
      { versao: '0.16.1', maquinas: 3, online: 0, percentual: 50 },
      { versao: 'desconhecida', maquinas: 1, online: 0, percentual: 16.7 },
    ]);
  });

  it('por cliente: quem tem mais máquinas paradas há mais de 1 dia vem primeiro; "nunca falou" não conta como parada de dias', () => {
    expect(r.porCliente.map((c) => c.clienteNome)).toEqual(['Beta', 'Alfa']);
    const [beta, alfa] = r.porCliente;
    expect(beta).toEqual({
      clienteId: 'cli-b',
      clienteNome: 'Beta',
      maquinas: 4,
      comAgente: 3,
      online: 0,
      offline: 3,
      offlineMais1Dia: 2,
      offlineMais7Dias: 1,
      versoes: ['0.16.1', 'desconhecida'],
    });
    expect(alfa).toEqual({
      clienteId: 'cli-a',
      clienteNome: 'Alfa',
      maquinas: 3,
      comAgente: 3,
      online: 1,
      offline: 2,
      offlineMais1Dia: 1,
      offlineMais7Dias: 0,
      versoes: ['0.28.3', '0.16.1'],
    });
  });

  it('sem contato: só máquina com agente que está offline; parou de falar (a mais antiga primeiro), depois as que nunca falaram', () => {
    expect(r.semContato.map((x) => [x.nome, x.situacao, x.diasParada])).toEqual([
      ['PC-B1', 'parou_de_falar', 8],
      ['PC-B4', 'parou_de_falar', 3],
      ['PC-A2', 'parou_de_falar', 2],
      ['PC-B3', 'parou_de_falar', 0],
      ['PC-A3', 'nunca_falou', null],
    ]);
    expect(r.semContato.find((x) => x.nome === 'PC-B3')?.versao).toBe('desconhecida');
    expect(r.semContato.find((x) => x.nome === 'PC-A3')?.ultimoContatoEm).toBeNull();
  });

  it('frota vazia: tudo zerado, listas vazias e nenhum NaN', () => {
    const v = resumoDaFrota([], AGORA);
    expect(v.totais).toEqual({ maquinas: 0, semAgente: 0, comAgente: 0, online: 0, offline: 0, nuncaFalaram: 0 });
    expect(v.porVersao).toEqual([]);
    expect(v.porCliente).toEqual([]);
    expect(v.semContato).toEqual([]);
  });

  it('cliente só com máquinas sem agente aparece, sem percentual de versão e sem NaN', () => {
    const v = resumoDaFrota([m('Z1', 'Alfa', { statusAgente: 'sem_agente', versao: null, ultimoContatoEm: null })], AGORA);
    expect(v.porVersao).toEqual([]);
    expect(v.porCliente).toEqual([
      { clienteId: 'cli-a', clienteNome: 'Alfa', maquinas: 1, comAgente: 0, online: 0, offline: 0, offlineMais1Dia: 0, offlineMais7Dias: 0, versoes: [] },
    ]);
    expect(JSON.stringify(v)).not.toContain('NaN');
  });

  it('versão fora do formato vira "desconhecida" e não quebra a ordem', () => {
    const v = resumoDaFrota([m('Y1', 'Alfa', { versao: 'abc' }), m('Y2', 'Alfa', { versao: '0.9.0' }), m('Y3', 'Alfa', { versao: '0.10.0' })], AGORA);
    expect(v.porVersao.map((x) => x.versao)).toEqual(['0.10.0', '0.9.0', 'desconhecida']);
  });
});
