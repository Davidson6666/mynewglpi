// The search and the filter of the tweaks screen (2026-11-23): the search ignores accents and case, the filter picks the state; both together
// narrow the list of a column, and the counter of a column counts the applied ones over ALL of its tweaks (not only the shown ones).
import { describe, expect, it } from 'vitest';
import { contarAplicados, filtrarIds, normalizar } from './ajustes-filtro';

const rotulo = (id: string) =>
  ({
    a: 'Desligar a hibernação',
    b: 'Mostrar a extensão dos arquivos',
    c: 'Remover o Paciência (Solitaire)',
    d: 'Desligar a localização',
  })[id] ?? id;
const estados: Record<string, string> = { a: 'aplicado', b: 'nao_aplicado', c: 'desconhecido', d: 'parcial' };
const estadoDe = (id: string) => estados[id] ?? 'desconhecido';

describe('normalizar', () => {
  it('tira acento, espaço das pontas e caixa', () => {
    expect(normalizar('  HIBERNAÇÃO ')).toBe('hibernacao');
    expect(normalizar('Paciência')).toBe('paciencia');
  });
});

describe('filtrarIds', () => {
  const ids = ['a', 'b', 'c', 'd'];
  it('sem busca e sem filtro devolve tudo, na mesma ordem', () => {
    expect(filtrarIds(ids, { busca: '', estado: 'todos' }, rotulo, estadoDe)).toEqual(ids);
  });
  it('a busca acha sem acento e sem diferenciar maiúscula', () => {
    expect(filtrarIds(ids, { busca: 'hibernacao', estado: 'todos' }, rotulo, estadoDe)).toEqual(['a']);
    expect(filtrarIds(ids, { busca: 'PACIENCIA', estado: 'todos' }, rotulo, estadoDe)).toEqual(['c']);
    expect(filtrarIds(ids, { busca: 'desligar', estado: 'todos' }, rotulo, estadoDe)).toEqual(['a', 'd']);
  });
  it('o filtro de estado separa aplicados de não aplicados (parcial e sem leitura contam como "não aplicados")', () => {
    expect(filtrarIds(ids, { busca: '', estado: 'aplicados' }, rotulo, estadoDe)).toEqual(['a']);
    expect(filtrarIds(ids, { busca: '', estado: 'nao_aplicados' }, rotulo, estadoDe)).toEqual(['b', 'c', 'd']);
  });
  it('busca e filtro juntos', () => {
    expect(filtrarIds(ids, { busca: 'desligar', estado: 'aplicados' }, rotulo, estadoDe)).toEqual(['a']);
    expect(filtrarIds(ids, { busca: 'nada disso', estado: 'todos' }, rotulo, estadoDe)).toEqual([]);
  });
});

describe('contarAplicados', () => {
  it('conta só os aplicados, de todos os ids da coluna', () => {
    expect(contarAplicados(['a', 'b', 'c', 'd'], estadoDe)).toBe(1);
    expect(contarAplicados([], estadoDe)).toBe(0);
  });
});
