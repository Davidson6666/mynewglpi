// The filter of the list "Sem contato" of the Frota page (docs/superpowers/plans/2026-11-28-painel-frota.md, task 3).
import type { ResumoDaFrota } from '@glpi/shared';
import { describe, expect, it } from 'vitest';
import { filtrarSemContato } from './frota-filtro';

type Linha = ResumoDaFrota['semContato'][number];
const l = (nome: string, clienteId: string, dias: number | null): Linha => ({
  maquinaId: nome,
  nome,
  clienteId,
  clienteNome: clienteId === 'a' ? 'Alfa' : 'Beta',
  versao: '0.28.3',
  ultimoContatoEm: dias === null ? null : '2026-11-01T00:00:00.000Z',
  situacao: dias === null ? 'nunca_falou' : 'parou_de_falar',
  diasParada: dias,
});

const LISTA: Linha[] = [
  l('Recepção 01', 'a', 9),
  l('Recepção 02', 'a', 3),
  l('Enfermagem', 'b', 0),
  l('Caixa', 'b', null),
];
const nomes = (x: Linha[]) => x.map((y) => y.nome);

describe('filtrarSemContato', () => {
  it('sem filtro devolve tudo, na mesma ordem', () => {
    expect(nomes(filtrarSemContato(LISTA, { clienteId: '', minimo: 'todos', busca: '' }))).toEqual([
      'Recepção 01',
      'Recepção 02',
      'Enfermagem',
      'Caixa',
    ]);
  });

  it('filtra por cliente', () => {
    expect(nomes(filtrarSemContato(LISTA, { clienteId: 'b', minimo: 'todos', busca: '' }))).toEqual(['Enfermagem', 'Caixa']);
  });

  it('"mais de 1 dia" e "mais de 7 dias" tiram quem parou há menos e quem nunca falou', () => {
    expect(nomes(filtrarSemContato(LISTA, { clienteId: '', minimo: 'mais_1_dia', busca: '' }))).toEqual(['Recepção 01', 'Recepção 02']);
    expect(nomes(filtrarSemContato(LISTA, { clienteId: '', minimo: 'mais_7_dias', busca: '' }))).toEqual(['Recepção 01']);
  });

  it('a busca ignora acento e maiúscula', () => {
    expect(nomes(filtrarSemContato(LISTA, { clienteId: '', minimo: 'todos', busca: 'RECEPCAO' }))).toEqual(['Recepção 01', 'Recepção 02']);
    expect(nomes(filtrarSemContato(LISTA, { clienteId: '', minimo: 'todos', busca: 'nao existe' }))).toEqual([]);
  });

  it('os três filtros juntos', () => {
    expect(nomes(filtrarSemContato(LISTA, { clienteId: 'a', minimo: 'mais_1_dia', busca: '02' }))).toEqual(['Recepção 02']);
  });
});
