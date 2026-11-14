import { describe, expect, it } from 'vitest';
import { ACOES_EM_LOTE } from './acoes-remotas.js';
import {
  ACOES_AGENDAVEIS,
  JANELA_PADRAO_HORAS,
  REPETICOES,
  ROTULO_REPETICAO,
  criarAgendamentoSchema,
  descreverQuando,
} from './agendamentos.js';

const base = {
  acao: 'correcao_rapida',
  alvo: 'todas',
  repeticao: 'diaria',
  hora: '22:00',
};
const ok = (extra: Record<string, unknown>) =>
  criarAgendamentoSchema.safeParse({ ...base, ...extra });
const id = '3f8e6f5a-1c2b-4d3e-9a4b-5c6d7e8f9a0b';

describe('o que se pode agendar', () => {
  it('só ações de leitura e reparo: um pedaço das que já vão em lote, nunca reiniciar, renomear, desinstalar nem papel de parede', () => {
    for (const a of ACOES_AGENDAVEIS) expect(ACOES_EM_LOTE as readonly string[]).toContain(a);
    for (const proibida of [
      'reiniciar',
      'renomear_computador',
      'programa_desinstalar',
      'servico_parar',
      'servico_reiniciar',
      'rede_redefinir',
      'papel_de_parede_aplicar',
      'papel_de_parede_ler',
    ]) {
      expect(ACOES_AGENDAVEIS as readonly string[]).not.toContain(proibida);
      expect(ok({ acao: proibida }).success).toBe(false);
    }
  });

  it('toda repetição tem rótulo', () => {
    for (const r of REPETICOES) expect(ROTULO_REPETICAO[r].length).toBeGreaterThan(0);
  });
});

describe('criar um agendamento', () => {
  it('aceita a repetição diária, com a janela padrão', () => {
    const r = ok({});
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.janelaHoras).toBe(JANELA_PADRAO_HORAS);
  });

  it('semanal exige o dia da semana (0 a 6) e mensal o dia do mês (1 a 28)', () => {
    expect(ok({ repeticao: 'semanal' }).success).toBe(false);
    expect(ok({ repeticao: 'semanal', diaDaSemana: 3 }).success).toBe(true);
    expect(ok({ repeticao: 'semanal', diaDaSemana: 7 }).success).toBe(false);
    expect(ok({ repeticao: 'mensal' }).success).toBe(false);
    expect(ok({ repeticao: 'mensal', diaDoMes: 15 }).success).toBe(true);
    expect(ok({ repeticao: 'mensal', diaDoMes: 29 }).success).toBe(false);
    expect(ok({ repeticao: 'mensal', diaDoMes: 0 }).success).toBe(false);
  });

  it('"uma vez" exige a data; as outras não aceitam data nem os dias dos outros tipos', () => {
    expect(ok({ repeticao: 'uma_vez' }).success).toBe(false);
    expect(ok({ repeticao: 'uma_vez', dataInicial: '2026-12-01' }).success).toBe(true);
    expect(ok({ repeticao: 'uma_vez', dataInicial: '2026-02-30' }).success).toBe(false);
    expect(ok({ dataInicial: '2026-12-01' }).success).toBe(false);
    expect(ok({ diaDaSemana: 2 }).success).toBe(false);
    expect(ok({ diaDoMes: 2 }).success).toBe(false);
  });

  it('a hora é HH:MM de 00:00 a 23:59', () => {
    expect(ok({ hora: '00:00' }).success).toBe(true);
    expect(ok({ hora: '23:59' }).success).toBe(true);
    expect(ok({ hora: '24:00' }).success).toBe(false);
    expect(ok({ hora: '9:30' }).success).toBe(false);
    expect(ok({ hora: '22:60' }).success).toBe(false);
  });

  it('a janela vai de 1 a 12 horas', () => {
    expect(ok({ janelaHoras: 1 }).success).toBe(true);
    expect(ok({ janelaHoras: 12 }).success).toBe(true);
    expect(ok({ janelaHoras: 0 }).success).toBe(false);
    expect(ok({ janelaHoras: 13 }).success).toBe(false);
  });

  it('"as marcadas" exige de 1 a 100 máquinas sem repetir; "todas" não aceita lista', () => {
    expect(ok({ alvo: 'selecionadas' }).success).toBe(false);
    expect(ok({ alvo: 'selecionadas', maquinaIds: [] }).success).toBe(false);
    expect(ok({ alvo: 'selecionadas', maquinaIds: [id] }).success).toBe(true);
    expect(ok({ alvo: 'selecionadas', maquinaIds: [id, id] }).success).toBe(false);
    expect(ok({ maquinaIds: [id] }).success).toBe(false);
  });

  it('o nome é opcional e curto; campo desconhecido é recusado', () => {
    expect(ok({ nome: 'Limpeza da madrugada' }).success).toBe(true);
    expect(ok({ nome: 'x'.repeat(101) }).success).toBe(false);
    expect(ok({ qualquer: 1 }).success).toBe(false);
  });
});

describe('o texto de quando roda', () => {
  const quando = (a: Parameters<typeof descreverQuando>[0]) => descreverQuando(a);
  it('diz a repetição, o dia e a hora em português', () => {
    expect(
      quando({
        repeticao: 'diaria',
        hora: '22:00',
        dataInicial: null,
        diaDaSemana: null,
        diaDoMes: null,
      }),
    ).toBe('Todo dia, às 22:00');
    expect(
      quando({
        repeticao: 'semanal',
        hora: '08:30',
        dataInicial: null,
        diaDaSemana: 1,
        diaDoMes: null,
      }),
    ).toBe('Toda segunda-feira, às 08:30');
    expect(
      quando({
        repeticao: 'semanal',
        hora: '08:30',
        dataInicial: null,
        diaDaSemana: 0,
        diaDoMes: null,
      }),
    ).toBe('Todo domingo, às 08:30');
    expect(
      quando({
        repeticao: 'mensal',
        hora: '22:00',
        dataInicial: null,
        diaDaSemana: null,
        diaDoMes: 15,
      }),
    ).toBe('Todo dia 15 do mês, às 22:00');
    expect(
      quando({
        repeticao: 'uma_vez',
        hora: '22:00',
        dataInicial: '2026-12-01',
        diaDaSemana: null,
        diaDoMes: null,
      }),
    ).toBe('Uma vez, em 01/12/2026, às 22:00');
  });
});
