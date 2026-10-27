import { describe, expect, it } from 'vitest';
import {
  consultaRelatorioSchema,
  exportarRelatorioSchema,
  limitesDoPeriodo,
  mesDaData,
} from './relatorios.js';

describe('o período de um relatório', () => {
  it('aceita um mês e um dia só, e recusa data inválida, invertida ou longa demais', () => {
    expect(consultaRelatorioSchema.safeParse({ de: '2026-10-01', ate: '2026-10-31' }).success).toBe(
      true,
    );
    expect(consultaRelatorioSchema.safeParse({ de: '2026-10-05', ate: '2026-10-05' }).success).toBe(
      true,
    );
    for (const ruim of [
      { de: '2026-10-31', ate: '2026-10-01' },
      { de: '2026-02-30', ate: '2026-03-01' },
      { de: '2026-1-1', ate: '2026-10-01' },
      { de: '2025-01-01', ate: '2026-10-01' },
      { de: '2026-10-01' },
      { de: '2026-10-01', ate: '2026-10-31', extra: 1 },
    ]) {
      expect(consultaRelatorioSchema.safeParse(ruim).success, JSON.stringify(ruim)).toBe(false);
    }
    // One year (366 days) is the longest.
    expect(consultaRelatorioSchema.safeParse({ de: '2026-01-01', ate: '2026-12-31' }).success).toBe(
      true,
    );
  });

  it('as recomendações perdem os caracteres de controle mas mantêm as quebras de linha, e têm limite', () => {
    const ok = exportarRelatorioSchema.parse({
      de: '2026-10-01',
      ate: '2026-10-31',
      recomendacoes: '  Trocar o roteador\u0000.\nRever o backup\r\n ',
    });
    expect(ok.recomendacoes).toBe('Trocar o roteador.\nRever o backup');
    expect(ok.formato).toBe('csv');
    const longo = exportarRelatorioSchema.safeParse({
      de: '2026-10-01',
      ate: '2026-10-31',
      recomendacoes: 'x'.repeat(2001),
    });
    expect(longo.success).toBe(false);
  });
});

describe('limitesDoPeriodo e mesDaData', () => {
  it('vai da meia-noite de Brasília do primeiro dia até a meia-noite depois do último', () => {
    const { inicio, fimExclusivo } = limitesDoPeriodo('2026-10-01', '2026-10-31');
    expect(inicio.toISOString()).toBe('2026-10-01T03:00:00.000Z');
    expect(fimExclusivo.toISOString()).toBe('2026-11-01T03:00:00.000Z');
    const um = limitesDoPeriodo('2026-10-05', '2026-10-05');
    expect(um.fimExclusivo.getTime() - um.inicio.getTime()).toBe(86_400_000);
  });
  it('acha o primeiro e o último dia do mês, inclusive em fevereiro', () => {
    expect(mesDaData('2026-10-27')).toEqual({ de: '2026-10-01', ate: '2026-10-31' });
    expect(mesDaData('2028-02-10')).toEqual({ de: '2028-02-01', ate: '2028-02-29' });
    expect(mesDaData('2027-02-10')).toEqual({ de: '2027-02-01', ate: '2027-02-28' });
  });
});
