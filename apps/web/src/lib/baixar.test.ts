import { describe, expect, it } from 'vitest';
import { nomeDoArquivo } from './baixar';

describe('nomeDoArquivo', () => {
  it('lê o nome sugerido pelo servidor e ignora o que tentar sair da pasta', () => {
    expect(
      nomeDoArquivo('attachment; filename="relatorio-sla-2026-10-01-a-2026-10-31.csv"', 'x.csv'),
    ).toBe('relatorio-sla-2026-10-01-a-2026-10-31.csv');
    expect(nomeDoArquivo('attachment; filename="../../x.csv"', 'padrao.csv')).toBe('padrao.csv');
    expect(nomeDoArquivo(null, 'padrao.csv')).toBe('padrao.csv');
  });
});
