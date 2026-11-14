import { describe, expect, it } from 'vitest';
import {
  DIAS_PADRAO_DO_BACKUP,
  OPCOES_DE_BACKUP,
  PROGRAMAS_DE_BACKUP,
  ROTULO_ESTADO_BACKUP,
  definirBackupSchema,
  estadoDoBackup,
  esperadoDaMaquina,
} from './backup.js';

const agora = new Date('2026-11-14T12:00:00Z');
const recente = '2026-11-14T03:00:00Z';
const velho = '2026-11-08T03:00:00Z';

const veeam = { programa: 'veeam' as const, diasMaximos: 3 };
const inventario = (nomes: string[], servicos: [string, 'rodando' | 'parado'][]) => ({
  software: nomes.map((nome) => ({ nome })),
  servicos: servicos.map(([nome, estado]) => ({ nome, estado })),
});

describe('a lista fixa de programas', () => {
  it('cada programa tem nome, padrão de programa e de serviço; as opções somam Windows e "nenhum"', () => {
    expect(PROGRAMAS_DE_BACKUP.map((p) => p.id)).toEqual([
      'veeam',
      'acronis',
      'macrium',
      'iperius',
      'easeus',
      'backblaze',
      'duplicati',
    ]);
    expect(OPCOES_DE_BACKUP).toEqual([
      'windows',
      ...PROGRAMAS_DE_BACKUP.map((p) => p.id),
      'nenhum',
    ]);
    expect(DIAS_PADRAO_DO_BACKUP).toBe(3);
  });
});

describe('o estado do backup de uma máquina', () => {
  it('sem expectativa: "não definido"', () => {
    const r = estadoDoBackup({ esperado: null, inventario: null, coletadoEm: null, agora });
    expect(r.estado).toBe('nao_definido');
  });

  it('marcada como sem backup', () => {
    const r = estadoDoBackup({
      esperado: { programa: 'nenhum', diasMaximos: 3 },
      inventario: null,
      coletadoEm: null,
      agora,
    });
    expect(r.estado).toBe('sem_backup');
  });

  it('sem inventário, ou inventário com mais de 3 dias, nunca é "em dia"', () => {
    const inv = inventario(
      ['Veeam Agent for Microsoft Windows'],
      [['VeeamEndpointBackupSvc', 'rodando']],
    );
    expect(
      estadoDoBackup({ esperado: veeam, inventario: null, coletadoEm: null, agora }).estado,
    ).toBe('sem_informacao');
    expect(
      estadoDoBackup({ esperado: veeam, inventario: inv, coletadoEm: velho, agora }).estado,
    ).toBe('sem_informacao');
    expect(
      estadoDoBackup({ esperado: veeam, inventario: inv, coletadoEm: recente, agora }).estado,
    ).toBe('em_dia');
  });

  it('terceiros: instalado e serviço rodando é "em dia" e a frase diz que a data ainda não é lida', () => {
    const inv = inventario(
      ['Veeam Agent for Microsoft Windows'],
      [['VeeamEndpointBackupSvc', 'rodando']],
    );
    const r = estadoDoBackup({ esperado: veeam, inventario: inv, coletadoEm: recente, agora });
    expect(r).toMatchObject({ estado: 'em_dia', programa: 'Veeam' });
    expect(r.motivo).toMatch(/data do último backup ainda não é lida/);
  });

  it('terceiros: serviço parado é "parado"; programa que não está na máquina é "não encontrado"', () => {
    const parado = inventario(['Veeam Agent'], [['VeeamEndpointBackupSvc', 'parado']]);
    expect(
      estadoDoBackup({ esperado: veeam, inventario: parado, coletadoEm: recente, agora }).estado,
    ).toBe('parado');
    const sem = inventario(['Google Chrome'], [['Spooler', 'rodando']]);
    expect(
      estadoDoBackup({ esperado: veeam, inventario: sem, coletadoEm: recente, agora }).estado,
    ).toBe('nao_encontrado');
  });

  it('terceiros: programa instalado e serviço não visto é "sem informação", nunca "em dia"', () => {
    const inv = inventario(['Veeam Agent'], [['Spooler', 'rodando']]);
    expect(
      estadoDoBackup({ esperado: veeam, inventario: inv, coletadoEm: recente, agora }).estado,
    ).toBe('sem_informacao');
  });

  it('um serviço rodando basta, mesmo que outro do mesmo programa esteja parado', () => {
    const inv = inventario(
      ['Veeam Agent'],
      [
        ['VeeamTransportSvc', 'parado'],
        ['VeeamEndpointBackupSvc', 'rodando'],
      ],
    );
    expect(
      estadoDoBackup({ esperado: veeam, inventario: inv, coletadoEm: recente, agora }).estado,
    ).toBe('em_dia');
  });

  it('Windows sem leitura do agente: "sem informação"', () => {
    const r = estadoDoBackup({
      esperado: { programa: 'windows', diasMaximos: 3 },
      inventario: inventario([], []),
      coletadoEm: recente,
      agora,
    });
    expect(r.estado).toBe('sem_informacao');
  });

  it('Windows com a leitura: em dia dentro do prazo, atrasado depois, falhou e nunca houve', () => {
    const win = { programa: 'windows' as const, diasMaximos: 3 };
    const base = { esperado: win, inventario: inventario([], []), coletadoEm: recente, agora };
    expect(
      estadoDoBackup({
        ...base,
        windows: { ultimoSucessoEm: '2026-11-12T22:00:00Z', ultimoFalhou: false },
      }).estado,
    ).toBe('em_dia');
    expect(
      estadoDoBackup({
        ...base,
        windows: { ultimoSucessoEm: '2026-11-09T22:00:00Z', ultimoFalhou: false },
      }).estado,
    ).toBe('atrasado');
    expect(
      estadoDoBackup({
        ...base,
        windows: { ultimoSucessoEm: '2026-11-13T22:00:00Z', ultimoFalhou: true },
      }).estado,
    ).toBe('atrasado');
    expect(
      estadoDoBackup({ ...base, windows: { ultimoSucessoEm: null, ultimoFalhou: null } }).estado,
    ).toBe('nao_encontrado');
  });

  it('todo estado tem rótulo', () => {
    for (const e of [
      'em_dia',
      'atrasado',
      'parado',
      'nao_encontrado',
      'sem_informacao',
      'sem_backup',
      'nao_definido',
    ] as const) {
      expect(ROTULO_ESTADO_BACKUP[e].length).toBeGreaterThan(0);
    }
  });
});

describe('o que a máquina espera', () => {
  const cliente = { programa: 'windows' as const, diasMaximos: 3 };
  it('a escolha da máquina vale mais que a do cliente; sem ela vale a do cliente', () => {
    expect(esperadoDaMaquina({ programa: 'veeam', diasMaximos: 5 }, cliente)).toEqual({
      programa: 'veeam',
      diasMaximos: 5,
      origem: 'maquina',
    });
    expect(esperadoDaMaquina(null, cliente)).toEqual({
      programa: 'windows',
      diasMaximos: 3,
      origem: 'cliente',
    });
    expect(esperadoDaMaquina(null, null)).toBeNull();
  });
});

describe('a escolha do técnico', () => {
  it('programa da lista (ou Windows, ou nenhum) e prazo de 1 a 30 dias; null tira a escolha', () => {
    expect(definirBackupSchema.safeParse({ programa: 'veeam', diasMaximos: 7 }).success).toBe(true);
    expect(definirBackupSchema.safeParse({ programa: 'nenhum' }).success).toBe(true);
    expect(definirBackupSchema.safeParse({ programa: null }).success).toBe(true);
    expect(definirBackupSchema.safeParse({ programa: 'outro' }).success).toBe(false);
    expect(definirBackupSchema.safeParse({ programa: 'veeam', diasMaximos: 0 }).success).toBe(
      false,
    );
    expect(definirBackupSchema.safeParse({ programa: 'veeam', diasMaximos: 31 }).success).toBe(
      false,
    );
    expect(definirBackupSchema.safeParse({ programa: 'veeam', x: 1 }).success).toBe(false);
    const r = definirBackupSchema.safeParse({ programa: 'windows' });
    expect(r.success && r.data.diasMaximos).toBe(3);
  });
});
