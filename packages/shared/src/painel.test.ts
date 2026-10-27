import { describe, expect, it } from 'vitest';
import { HORARIOS_PADRAO, type Calendario } from './calendario.js';
import { destacarPorCriticos, minutosDeResolucao } from './painel.js';

const cal: Calendario = { horarios: HORARIOS_PADRAO, feriados: [] };
// Brasília is UTC-3: 17:00 there is 20:00Z.
const brt = (dia: string, hora: string) => new Date(`${dia}T${hora}:00-03:00`);

describe('minutosDeResolucao (business time, paused time left out)', () => {
  // 2026-10-23 is a Friday, 24 a Saturday, 25 a Sunday, 26 a Monday.
  it('a ticket that crosses a weekend counts only the business hours (Fri 60 + Sat 240 + Mon 60)', () => {
    expect(
      minutosDeResolucao(brt('2026-10-23', '17:00'), brt('2026-10-26', '09:30'), [], cal),
    ).toBe(360);
  });

  it('time spent paused does not count (Sat 09:30-12:30 is 180 and Mon 08:30-09:00 is 30)', () => {
    const pausa = { inicio: brt('2026-10-24', '09:30'), fim: brt('2026-10-26', '09:00') };
    expect(
      minutosDeResolucao(brt('2026-10-23', '17:00'), brt('2026-10-26', '09:30'), [pausa], cal),
    ).toBe(150);
  });

  it('a pause still open at the resolution is cut there, one before the opening is ignored', () => {
    const aberta = { inicio: brt('2026-10-26', '08:30'), fim: null };
    const antiga = { inicio: brt('2026-10-01', '08:30'), fim: brt('2026-10-02', '08:30') };
    expect(
      minutosDeResolucao(
        brt('2026-10-26', '08:30'),
        brt('2026-10-26', '10:30'),
        [aberta, antiga],
        cal,
      ),
    ).toBe(0);
    expect(
      minutosDeResolucao(brt('2026-10-26', '08:30'), brt('2026-10-26', '10:30'), [antiga], cal),
    ).toBe(120);
  });

  it('is zero (never negative) when resolved outside business hours or before it was opened', () => {
    expect(
      minutosDeResolucao(brt('2026-10-25', '10:00'), brt('2026-10-25', '20:00'), [], cal),
    ).toBe(0);
    expect(
      minutosDeResolucao(brt('2026-10-26', '10:00'), brt('2026-10-26', '09:00'), [], cal),
    ).toBe(0);
  });
});

describe('destacarPorCriticos', () => {
  it('needs at least 5 tickets in the month and 60% of them critical', () => {
    expect(destacarPorCriticos(5, 3)).toBe(true);
    expect(destacarPorCriticos(10, 6)).toBe(true);
    expect(destacarPorCriticos(10, 5)).toBe(false);
    // Few tickets are never enough to point at a customer, even if all are critical.
    expect(destacarPorCriticos(4, 4)).toBe(false);
    expect(destacarPorCriticos(0, 0)).toBe(false);
  });
});
