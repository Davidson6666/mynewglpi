// The simple filter and sort of the machine list (David, 2026-12-05): by situation, and by name, newest registered, latest contact or longest without contact.
import { describe, expect, it } from 'vitest';
import type { MaquinaResumo } from '@/lib/tipos';
import { ordenar, passaSituacao } from './lista-ordem';

const AGORA = new Date('2026-12-05T12:00:00Z');
const horas = (h: number) => new Date(AGORA.getTime() - h * 3_600_000).toISOString();

const m = (nome: string, extra: Partial<MaquinaResumo> = {}): MaquinaResumo =>
  ({ id: nome, nome, statusAgente: 'sem_agente', ultimoContatoEm: null, ...extra }) as MaquinaResumo;

const online = m('B-online', { statusAgente: 'com_agente', ultimoContatoEm: horas(0) });
const offline = m('C-offline', { statusAgente: 'com_agente', ultimoContatoEm: horas(48) });
const semAgente = m('A-sem-agente', { cadastradaEm: horas(1) });
const todas = [online, offline, semAgente];

describe('passaSituacao', () => {
  it('vazio deixa passar tudo', () => {
    expect(todas.filter((x) => passaSituacao(x, '', AGORA))).toHaveLength(3);
  });
  it('separa online, offline e sem agente', () => {
    expect(todas.filter((x) => passaSituacao(x, 'online', AGORA))).toEqual([online]);
    expect(todas.filter((x) => passaSituacao(x, 'offline', AGORA))).toEqual([offline]);
    expect(todas.filter((x) => passaSituacao(x, 'sem_agente', AGORA))).toEqual([semAgente]);
  });
});

describe('ordenar', () => {
  it('nome: A a Z, sem mexer na lista de entrada', () => {
    const entrada = [offline, online, semAgente];
    expect(ordenar(entrada, 'nome').map((x) => x.nome)).toEqual([
      'A-sem-agente',
      'B-online',
      'C-offline',
    ]);
    expect(entrada[0]).toBe(offline);
  });
  it('recentes: cadastrada por último primeiro; sem data vai para o fim', () => {
    const velha = m('velha', { cadastradaEm: horas(100) });
    const nova = m('nova', { cadastradaEm: horas(2) });
    const semData = m('sem-data');
    expect(ordenar([velha, semData, nova], 'recentes').map((x) => x.nome)).toEqual([
      'nova',
      'velha',
      'sem-data',
    ]);
  });
  it('contato: falou por último primeiro; quem nunca falou vai para o fim', () => {
    expect(ordenar(todas, 'contato').map((x) => x.nome)).toEqual([
      'B-online',
      'C-offline',
      'A-sem-agente',
    ]);
  });
  it('sem_contato: quem está há mais tempo calado primeiro; quem nunca falou fica de fora do topo', () => {
    expect(ordenar(todas, 'sem_contato').map((x) => x.nome)).toEqual([
      'C-offline',
      'B-online',
      'A-sem-agente',
    ]);
  });
});
