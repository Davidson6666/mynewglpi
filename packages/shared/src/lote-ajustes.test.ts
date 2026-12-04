import { describe, expect, it } from 'vitest';
import { AJUSTES, AJUSTES_SEM_DESFAZER, CLASSE_AJUSTE } from './ajustes.js';
import {
  criarLoteSchema,
  criarPacoteSchema,
  fraseDoLote,
  fraseDoLoteConfere,
  loteExigeFrase,
  MAX_AJUSTES_LOTE,
  MAX_MAQUINAS_LOTE,
  MOTIVOS_PULO,
  ROTULO_MOTIVO_PULO,
} from './lote-ajustes.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const reversivel = AJUSTES.find((a) => CLASSE_AJUSTE[a] === 'essencial' && !AJUSTES_SEM_DESFAZER.includes(a))!;
const outro = AJUSTES.find((a) => a !== reversivel && CLASSE_AJUSTE[a] === 'essencial' && !AJUSTES_SEM_DESFAZER.includes(a))!;
const semDesfazer = AJUSTES_SEM_DESFAZER[0]!;
const maquinas = (n: number) => Array.from({ length: n }, (_, i) => uuid(i + 1));
const lote = (extra: object = {}) => ({ clienteId: uuid(999), maquinaIds: maquinas(2), acao: 'aplicar', ajustes: [reversivel], ...extra });

describe('the confirmation phrase of a batch', () => {
  it('names the number of machines', () => {
    expect(fraseDoLote(3)).toBe('sim quero aplicar em 3 máquinas');
  });

  it('ignores case, accents and extra spaces, but not the number', () => {
    expect(fraseDoLoteConfere('  SIM quero aplicar em 3 maquinas ', 3)).toBe(true);
    expect(fraseDoLoteConfere('sim quero aplicar em 3 máquinas', 3)).toBe(true);
    expect(fraseDoLoteConfere('sim quero aplicar em 3 maquinas', 4)).toBe(false);
    expect(fraseDoLoteConfere('sim quero aplicar', 3)).toBe(false);
  });
});

describe('when a batch asks for the phrase', () => {
  it('asks for a tweak that cannot be undone, or an advanced one', () => {
    expect(loteExigeFrase([semDesfazer], 'aplicar')).toBe(true);
    const avancado = AJUSTES.find((a) => CLASSE_AJUSTE[a] === 'avancado')!;
    expect(loteExigeFrase([reversivel, avancado], 'aplicar')).toBe(true);
  });

  it('does not ask for a simple tweak that can be undone', () => {
    expect(loteExigeFrase([reversivel], 'aplicar')).toBe(false);
    expect(loteExigeFrase([reversivel], 'desfazer')).toBe(false);
  });
});

describe('criarLoteSchema', () => {
  it('accepts a batch with loose tweaks and a batch with a package', () => {
    expect(criarLoteSchema.safeParse(lote()).success).toBe(true);
    expect(criarLoteSchema.safeParse(lote({ ajustes: undefined, pacoteId: uuid(7) })).success).toBe(true);
  });

  it('refuses no machine and more machines than the limit', () => {
    expect(criarLoteSchema.safeParse(lote({ maquinaIds: [] })).success).toBe(false);
    expect(criarLoteSchema.safeParse(lote({ maquinaIds: maquinas(MAX_MAQUINAS_LOTE) })).success).toBe(true);
    expect(criarLoteSchema.safeParse(lote({ maquinaIds: maquinas(MAX_MAQUINAS_LOTE + 1) })).success).toBe(false);
  });

  it('refuses a repeated machine, a repeated tweak and a tweak outside the catalog', () => {
    expect(criarLoteSchema.safeParse(lote({ maquinaIds: [uuid(1), uuid(1)] })).success).toBe(false);
    expect(criarLoteSchema.safeParse(lote({ ajustes: [reversivel, reversivel] })).success).toBe(false);
    expect(criarLoteSchema.safeParse(lote({ ajustes: ['nao_existe'] })).success).toBe(false);
  });

  it('refuses a package together with loose tweaks, or neither', () => {
    expect(criarLoteSchema.safeParse(lote({ pacoteId: uuid(7) })).success).toBe(false);
    expect(criarLoteSchema.safeParse(lote({ ajustes: undefined })).success).toBe(false);
  });

  it('refuses more tweaks than the limit, an unknown action and an extra field', () => {
    expect(MAX_AJUSTES_LOTE).toBe(30);
    expect(criarLoteSchema.safeParse(lote({ ajustes: AJUSTES.slice(0, MAX_AJUSTES_LOTE + 1) })).success).toBe(false);
    expect(criarLoteSchema.safeParse(lote({ acao: 'apagar' })).success).toBe(false);
    expect(criarLoteSchema.safeParse(lote({ extra: 1 })).success).toBe(false);
  });
});

describe('criarPacoteSchema', () => {
  it('accepts a named package of one customer or a general one', () => {
    expect(criarPacoteSchema.safeParse({ nome: 'Padrão hospital', clienteId: uuid(1), ajustes: [reversivel, outro] }).success).toBe(true);
    expect(criarPacoteSchema.safeParse({ nome: 'Geral', clienteId: null, ajustes: [reversivel] }).success).toBe(true);
  });

  it('refuses an empty name, a tweak outside the catalog, no tweak and a repeated tweak', () => {
    expect(criarPacoteSchema.safeParse({ nome: '  ', clienteId: null, ajustes: [reversivel] }).success).toBe(false);
    expect(criarPacoteSchema.safeParse({ nome: 'x', clienteId: null, ajustes: ['nao_existe'] }).success).toBe(false);
    expect(criarPacoteSchema.safeParse({ nome: 'x', clienteId: null, ajustes: [] }).success).toBe(false);
    expect(criarPacoteSchema.safeParse({ nome: 'x', clienteId: null, ajustes: [reversivel, reversivel] }).success).toBe(false);
  });
});

describe('the reasons to skip a machine', () => {
  it('have a text in Portuguese each', () => {
    for (const m of MOTIVOS_PULO) expect(ROTULO_MOTIVO_PULO[m].length).toBeGreaterThan(10);
  });
});
