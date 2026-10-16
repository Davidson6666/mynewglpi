import { describe, expect, it } from 'vitest';
import {
  HORARIOS_PADRAO,
  feriadosNacionais,
  instanteLocal,
  sextaFeiraSanta,
  somarCorrido,
  somarExpediente,
  type Calendario,
} from './calendario.js';
import { SLA_PADRAO, TRANSICOES, transicaoValida } from './chamados.js';

const cal: Calendario = { horarios: HORARIOS_PADRAO, feriados: feriadosNacionais(2026) };
const em = (data: string, hora: string) => instanteLocal(data, hora);

describe('holidays', () => {
  it('Good Friday is computed from Easter', () => {
    expect(sextaFeiraSanta(2026)).toBe('2026-04-03');
    expect(sextaFeiraSanta(2027)).toBe('2027-03-26');
  });
});

describe('first response: calendar time (criteria 5 and 7)', () => {
  for (const [urgencia, horas] of [
    ['critica', 1],
    ['alta', 4],
    ['media', 8],
    ['baixa', 24],
  ] as const) {
    it(`${urgencia}: ${horas}h, also on weekends and out of hours`, () => {
      const sabadoNoite = em('2026-05-09', '22:00');
      const prazo = somarCorrido(sabadoNoite, SLA_PADRAO[urgencia].respostaMin);
      expect(prazo?.getTime()).toBe(sabadoNoite.getTime() + horas * 3_600_000);
    });
  }

  it('critical opened on the 21/04/2026 holiday at 10:00 is due at 11:00', () => {
    expect(somarCorrido(em('2026-04-21', '10:00'), 60)).toEqual(em('2026-04-21', '11:00'));
  });
});

describe('resolution in business hours (criterion 6, with the 12:00-13:30 lunch break)', () => {
  it('alta opened Friday 17:30 is due Monday 12:00', () => {
    expect(somarExpediente(em('2026-04-17', '17:30'), 480, cal)).toEqual(em('2026-04-20', '12:00'));
  });

  it('alta opened Monday 20/04 17:30, with 21/04 closed, is due Wednesday 22/04 17:30', () => {
    expect(somarExpediente(em('2026-04-20', '17:30'), 480, cal)).toEqual(em('2026-04-22', '17:30'));
  });

  it('baixa with a pause in aguardando_cliente across a weekend does not count the pause', () => {
    const inicio = em('2026-05-04', '08:30'); // Monday
    expect(somarExpediente(inicio, 2400, cal)).toEqual(em('2026-05-08', '18:00'));
    const pausa = { inicio: em('2026-05-08', '17:00'), fim: em('2026-05-11', '09:00') };
    expect(somarExpediente(inicio, 2400, cal, [pausa])).toEqual(em('2026-05-11', '10:00'));
  });

  it('lunch break does not count', () => {
    expect(somarExpediente(em('2026-05-11', '11:00'), 120, cal)).toEqual(em('2026-05-11', '14:30'));
  });

  it('starting out of hours counts from the next opening', () => {
    expect(somarExpediente(em('2026-05-10', '15:00'), 60, cal)).toEqual(em('2026-05-11', '09:30'));
  });
});

describe('auto-close after 24 business hours (criterion 8)', () => {
  it('resolved Friday 17:00 closes Wednesday 11:30', () => {
    expect(somarExpediente(em('2026-05-08', '17:00'), 1440, cal)).toEqual(
      em('2026-05-13', '11:30'),
    );
  });
});

describe('pauses (criterion 9)', () => {
  it('a pause that started before the ticket counts only after the ticket opened', () => {
    const pausa = { inicio: em('2026-05-12', '09:00'), fim: em('2026-05-12', '11:00') };
    expect(somarCorrido(em('2026-05-12', '10:00'), 240, [pausa])).toEqual(
      em('2026-05-12', '15:00'),
    );
  });

  it('an open pause stops the clock; when it ends the remaining time continues', () => {
    const inicio = em('2026-05-12', '11:00');
    const aberta = { inicio: em('2026-05-12', '13:30'), fim: null };
    expect(somarCorrido(inicio, 240, [aberta])).toBeNull();
    expect(somarExpediente(inicio, 480, cal, [aberta])).toBeNull();
    const fechada = { inicio: aberta.inicio, fim: em('2026-05-12', '16:00') };
    expect(somarCorrido(inicio, 240, [fechada])).toEqual(em('2026-05-12', '17:30'));
  });
});

describe('reduced-hours holiday (criterion 23)', () => {
  it('counts only the informed interval', () => {
    const comReduzido: Calendario = {
      horarios: HORARIOS_PADRAO,
      feriados: [
        ...feriadosNacionais(2026),
        {
          data: '2026-12-24',
          tipo: 'horario_reduzido',
          horarioInicio: '08:30',
          horarioFim: '12:00',
        },
      ],
    };
    // 24/12: 3h30; 25/12 closed; Sat 26: 4h (7h30); Mon 28: 30 min -> 09:00.
    expect(somarExpediente(em('2026-12-24', '08:30'), 480, comReduzido)).toEqual(
      em('2026-12-28', '09:00'),
    );
  });
});

describe('status transitions', () => {
  it('fechado -> em_atendimento is invalid (criterion 3); reopening goes to aberto', () => {
    expect(transicaoValida('fechado', 'em_atendimento')).toBe(false);
    expect(transicaoValida('fechado', 'aberto')).toBe(true);
    expect(transicaoValida('resolvido', 'aberto')).toBe(true);
    expect(transicaoValida('aberto', 'fechado')).toBe(false);
  });

  it('no status transitions to itself', () => {
    for (const [de, paras] of Object.entries(TRANSICOES)) expect(paras).not.toContain(de);
  });
});
