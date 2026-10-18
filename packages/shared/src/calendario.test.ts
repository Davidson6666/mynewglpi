import { describe, expect, it } from 'vitest';
import {
  HORARIOS_PADRAO,
  diasUteisRestantes,
  feriadosNacionais,
  instanteLocal,
  minutosDeExpedienteEntre,
  sextaFeiraSanta,
  somarCorrido,
  somarExpediente,
  type Calendario,
} from './calendario.js';
import {
  FECHAMENTO_AUTOMATICO_MIN_EXPEDIENTE,
  SLA_PADRAO,
  TRANSICOES,
  transicaoValida,
} from './chamados.js';
import { textoPrazoConfirmacao } from './portal-api.js';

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

describe('business days left to confirm (docs/etapa-4.md, step 9)', () => {
  const prazoDe = (resolvido: Date) =>
    somarExpediente(resolvido, FECHAMENTO_AUTOMATICO_MIN_EXPEDIENTE, cal) as Date;

  it('business minutes between two instants: lunch break and Saturday', () => {
    // Friday 16:00 to Monday 09:00: 2 h Friday + 4 h Saturday + 30 min Monday.
    expect(
      minutosDeExpedienteEntre(em('2026-10-16', '16:00'), em('2026-10-19', '09:00'), cal),
    ).toBe(2 * 60 + 4 * 60 + 30);
    // Over the lunch break (12:00 to 13:30) nothing counts.
    expect(
      minutosDeExpedienteEntre(em('2026-10-19', '11:00'), em('2026-10-19', '14:30'), cal),
    ).toBe(60 + 60);
    expect(
      minutosDeExpedienteEntre(em('2026-10-18', '10:00'), em('2026-10-18', '18:00'), cal),
    ).toBe(0); // Sunday
    expect(
      minutosDeExpedienteEntre(em('2026-10-19', '10:00'), em('2026-10-19', '09:00'), cal),
    ).toBe(0);
  });

  it('resolved on a Friday afternoon: 3 business days at the start, and the days go down on working time only', () => {
    const resolvido = em('2026-10-16', '16:00');
    const prazo = prazoDe(resolvido);
    // Fri 2 h + Sat 4 h + Mon 8 h + Tue 8 h + Wed 2 h = 24 h: Wednesday 10:30.
    expect(prazo.toISOString()).toBe(em('2026-10-21', '10:30').toISOString());
    expect(diasUteisRestantes(resolvido, prazo, cal)).toBe(3);
    // Saturday 10:00: Sat 2.5 h + Mon 8 + Tue 8 + Wed 2 = 20.5 h -> 3 days.
    expect(diasUteisRestantes(em('2026-10-17', '10:00'), prazo, cal)).toBe(3);
    // Sunday does not use any time: same as Saturday evening.
    expect(minutosDeExpedienteEntre(em('2026-10-17', '12:30'), prazo, cal)).toBe(
      minutosDeExpedienteEntre(em('2026-10-18', '15:00'), prazo, cal),
    );
    // Tuesday 17:00: 1 h + Wed 2 h = 3 h -> less than one business day.
    expect(minutosDeExpedienteEntre(em('2026-10-20', '17:00'), prazo, cal)).toBe(180);
    expect(diasUteisRestantes(em('2026-10-20', '17:00'), prazo, cal)).toBe(1);
    expect(diasUteisRestantes(prazo, prazo, cal)).toBe(0);
    expect(diasUteisRestantes(em('2026-10-22', '09:00'), prazo, cal)).toBe(0); // past the deadline
  });

  it('close to a closed holiday: Independência (Monday 07/09/2026) uses no time', () => {
    expect(cal.feriados.some((f) => f.data === '2026-09-07' && f.tipo === 'fechado')).toBe(true);
    const resolvido = em('2026-09-04', '16:00'); // Friday afternoon, right before the holiday weekend
    const prazo = prazoDe(resolvido);
    // Fri 2 h + Sat 4 h + (Mon closed) + Tue 8 h + Wed 8 h + Thu 2 h: Thursday 10/09 10:30,
    // one business day later than without the holiday (Wednesday 09/09 10:30).
    expect(prazo.toISOString()).toBe(em('2026-09-10', '10:30').toISOString());
    const semFeriado: Calendario = { horarios: HORARIOS_PADRAO, feriados: [] };
    expect(
      somarExpediente(resolvido, FECHAMENTO_AUTOMATICO_MIN_EXPEDIENTE, semFeriado)?.toISOString(),
    ).toBe(em('2026-09-09', '10:30').toISOString());
    expect(diasUteisRestantes(resolvido, prazo, cal)).toBe(3);
    // Friday evening: Sat 4 h + Tue 8 h + Wed 8 h + Thu 2 h = 22 h.
    expect(minutosDeExpedienteEntre(em('2026-09-04', '18:00'), prazo, cal)).toBe(22 * 60);
    // The holiday itself spends nothing: Sunday afternoon and Monday noon leave the same 18 h.
    expect(minutosDeExpedienteEntre(em('2026-09-06', '15:00'), prazo, cal)).toBe(18 * 60);
    expect(minutosDeExpedienteEntre(em('2026-09-07', '12:00'), prazo, cal)).toBe(18 * 60);
    expect(diasUteisRestantes(em('2026-09-07', '12:00'), prazo, cal)).toBe(3);
    // Tuesday evening: only Wed 8 h + Thu 2 h are left, so the count drops to 2 days.
    expect(diasUteisRestantes(em('2026-09-08', '18:00'), prazo, cal)).toBe(Math.ceil((8 + 2) / 8));
  });

  it('the sentence says "less than 1 day", "1 day" and "N days"', () => {
    expect(textoPrazoConfirmacao(0)).toBe('O prazo para confirmar termina agora.');
    expect(textoPrazoConfirmacao(-5)).toBe('O prazo para confirmar termina agora.');
    expect(textoPrazoConfirmacao(179)).toBe('Falta menos de 1 dia útil para confirmar.');
    expect(textoPrazoConfirmacao(480)).toBe('Falta 1 dia útil para confirmar.');
    expect(textoPrazoConfirmacao(481)).toBe('Faltam 2 dias úteis para confirmar.');
    expect(textoPrazoConfirmacao(1440)).toBe('Faltam 3 dias úteis para confirmar.');
  });
});
