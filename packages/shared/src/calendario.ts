// Business-hours calendar (docs/etapa-3.md, "Horário de atendimento"). Pure functions, so the
// API, the scheduler and the tests use the same rules.
//
// Time zone: Brasília, UTC-3. Brazil has had no daylight saving time since 2019, so a fixed
// offset is exact. Revisit if DST returns.

export const DESLOCAMENTO_BRASILIA_MIN = -180;
const MINUTO = 60_000;

export interface HorarioDia {
  /** 0 = Sunday ... 6 = Saturday. */
  diaSemana: number;
  inicio: string; // 'HH:MM'
  fim: string;
  pausaInicio: string | null;
  pausaFim: string | null;
}

export interface Feriado {
  data: string; // 'YYYY-MM-DD' (local date)
  tipo: 'fechado' | 'horario_reduzido';
  horarioInicio: string | null;
  horarioFim: string | null;
}

export interface Calendario {
  horarios: HorarioDia[];
  feriados: Feriado[];
}

/** A pause; `fim` null means it is still running. */
export interface Pausa {
  inicio: Date;
  fim: Date | null;
}

/** Approved business hours: Mon-Fri 08:30-12:00 and 13:30-18:00; Sat 08:30-12:30. */
export const HORARIOS_PADRAO: HorarioDia[] = [
  ...[1, 2, 3, 4, 5].map((diaSemana) => ({
    diaSemana,
    inicio: '08:30',
    fim: '18:00',
    pausaInicio: '12:00',
    pausaFim: '13:30',
  })),
  { diaSemana: 6, inicio: '08:30', fim: '12:30', pausaInicio: null, pausaFim: null },
];

/** Local (Brasília) calendar date of an instant, 'YYYY-MM-DD'. */
export function dataLocal(d: Date): string {
  return new Date(d.getTime() + DESLOCAMENTO_BRASILIA_MIN * MINUTO).toISOString().slice(0, 10);
}

/** Instant for a local date and 'HH:MM'. */
export function instanteLocal(data: string, hora: string): Date {
  const [a, m, d] = data.split('-').map(Number);
  const [h, mi] = hora.split(':').map(Number);
  return new Date(
    Date.UTC(a ?? 0, (m ?? 1) - 1, d ?? 1, h ?? 0, mi ?? 0) - DESLOCAMENTO_BRASILIA_MIN * MINUTO,
  );
}

function proximoDia(data: string): string {
  const t = Date.parse(`${data}T00:00:00Z`) + 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

function diaDaSemana(data: string): number {
  return new Date(`${data}T00:00:00Z`).getUTCDay();
}

type Faixa = [number, number]; // epoch ms

/** Working intervals of a local date, already considering holidays. */
export function faixasDoDia(data: string, cal: Calendario): Faixa[] {
  const feriado = cal.feriados.find((f) => f.data === data);
  if (feriado?.tipo === 'fechado') return [];
  if (feriado?.tipo === 'horario_reduzido') {
    if (!feriado.horarioInicio || !feriado.horarioFim) return [];
    return [
      [
        instanteLocal(data, feriado.horarioInicio).getTime(),
        instanteLocal(data, feriado.horarioFim).getTime(),
      ],
    ];
  }
  const h = cal.horarios.find((x) => x.diaSemana === diaDaSemana(data));
  if (!h) return [];
  const ini = instanteLocal(data, h.inicio).getTime();
  const fim = instanteLocal(data, h.fim).getTime();
  if (h.pausaInicio && h.pausaFim) {
    const faixas: Faixa[] = [
      [ini, instanteLocal(data, h.pausaInicio).getTime()],
      [instanteLocal(data, h.pausaFim).getTime(), fim],
    ];
    return faixas.filter(([a, b]) => b > a);
  }
  return fim > ini ? [[ini, fim]] : [];
}

/** Removes pauses from intervals. An open pause removes everything after its start. */
function semPausas(faixas: Faixa[], pausas: Pausa[]): Faixa[] {
  let r = faixas;
  for (const p of pausas) {
    const pi = p.inicio.getTime();
    const pf = p.fim ? p.fim.getTime() : Number.POSITIVE_INFINITY;
    r = r.flatMap(([a, b]): Faixa[] => {
      if (pf <= a || pi >= b) return [[a, b]];
      const partes: Faixa[] = [];
      if (pi > a) partes.push([a, pi]);
      if (pf < b) partes.push([pf, b]);
      return partes;
    });
  }
  return r;
}

const LIMITE_DIAS = 3660;

/**
 * Deadline after `minutos` of business time starting at `inicio`, skipping pauses.
 * Returns null while an open pause stops the clock before the deadline is reached.
 */
export function somarExpediente(
  inicio: Date,
  minutos: number,
  cal: Calendario,
  pausas: Pausa[] = [],
): Date | null {
  let restante = minutos * MINUTO;
  if (restante <= 0) return inicio;
  const cursor = inicio.getTime();
  const pausaAberta = pausas.find((p) => p.fim === null);
  let data = dataLocal(inicio);
  for (let i = 0; i < LIMITE_DIAS; i++) {
    for (const [a, b] of semPausas(faixasDoDia(data, cal), pausas)) {
      const s = Math.max(a, cursor);
      if (b <= s) continue;
      if (b - s >= restante) return new Date(s + restante);
      restante -= b - s;
    }
    if (
      pausaAberta &&
      instanteLocal(proximoDia(data), '00:00').getTime() > pausaAberta.inicio.getTime()
    ) {
      return null;
    }
    data = proximoDia(data);
  }
  throw new Error('business calendar has no working time');
}

/** One business day is 8 hours of working time (docs/etapa-3.md). */
export const MINUTOS_POR_DIA_UTIL = 8 * 60;

/**
 * Minutes of business time between two instants, with the same working hours, lunch break
 * and holidays used for every deadline. Zero when `fim` is not after `inicio`.
 */
export function minutosDeExpedienteEntre(inicio: Date, fim: Date, cal: Calendario): number {
  if (fim.getTime() <= inicio.getTime()) return 0;
  let totalMs = 0;
  let data = dataLocal(inicio);
  const ultimo = dataLocal(fim);
  for (let i = 0; i < LIMITE_DIAS && data <= ultimo; i++) {
    for (const [a, b] of faixasDoDia(data, cal)) {
      const de = Math.max(a, inicio.getTime());
      const ate = Math.min(b, fim.getTime());
      if (ate > de) totalMs += ate - de;
    }
    data = proximoDia(data);
  }
  return totalMs / MINUTO;
}

/** Business days left until `prazo`, counting a started day as a day (rounded up). */
export function diasUteisRestantes(agora: Date, prazo: Date, cal: Calendario): number {
  return Math.ceil(minutosDeExpedienteEntre(agora, prazo, cal) / MINUTOS_POR_DIA_UTIL);
}

/** Deadline after `minutos` of calendar time, skipping pauses (null while paused). */
export function somarCorrido(inicio: Date, minutos: number, pausas: Pausa[] = []): Date | null {
  let restante = minutos * MINUTO;
  let cursor = inicio.getTime();
  const ordenadas = [...pausas].sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
  for (const p of ordenadas) {
    const pi = p.inicio.getTime();
    const pf = p.fim ? p.fim.getTime() : null;
    if (pf !== null && pf <= cursor) continue;
    if (pi > cursor) {
      if (pi - cursor >= restante) return new Date(cursor + restante);
      restante -= pi - cursor;
    }
    if (pf === null) return null;
    cursor = Math.max(cursor, pf);
  }
  return new Date(cursor + restante);
}

/** Good Friday of a year (Easter by the anonymous Gregorian algorithm, minus 2 days). */
export function sextaFeiraSanta(ano: number): string {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  const pascoa = Date.UTC(ano, mes - 1, dia);
  return new Date(pascoa - 2 * 86_400_000).toISOString().slice(0, 10);
}

/** National holidays of the initial load (all `fechado`). Municipal ones are added on screen. */
export function feriadosNacionais(ano: number): (Feriado & { descricao: string })[] {
  const d = (mmdd: string) => `${ano}-${mmdd}`;
  return [
    [d('01-01'), 'Confraternização Universal'],
    [sextaFeiraSanta(ano), 'Sexta-feira Santa'],
    [d('04-21'), 'Tiradentes'],
    [d('05-01'), 'Dia do Trabalho'],
    [d('09-07'), 'Independência'],
    [d('12-25'), 'Natal'],
  ].map(([data = '', descricao = '']) => ({
    data,
    descricao,
    tipo: 'fechado' as const,
    horarioInicio: null,
    horarioFim: null,
  }));
}
