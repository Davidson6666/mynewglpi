import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  calcularDispensaAte,
  CHAVE_INSTALACAO_DISPENSADA,
  deveMostrarInstalacao,
  guardarDispensa,
  lerDispensaAte,
} from './instalacao';

const AGORA = new Date('2026-10-17T10:00:00-03:00');
const DIA = 24 * 60 * 60 * 1000;

/** In-memory localStorage with the methods the module uses. */
function armazemFalso(dados = new Map<string, string>()) {
  return {
    dados,
    getItem: (chave: string) => dados.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      dados.set(chave, String(valor));
    },
    removeItem: (chave: string) => {
      dados.delete(chave);
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('calcularDispensaAte', () => {
  it('soma exatamente 30 dias ao instante dado', () => {
    expect(calcularDispensaAte(AGORA)).toBe(AGORA.getTime() + 30 * DIA);
  });
});

describe('deveMostrarInstalacao', () => {
  const base = { agora: AGORA, dispensadoAte: null, jaInstalado: false, temEvento: true };

  it('mostra quando há oferta, o app não está instalado e nunca foi dispensado', () => {
    expect(deveMostrarInstalacao(base)).toBe(true);
  });

  it('não mostra sem a oferta do navegador', () => {
    expect(deveMostrarInstalacao({ ...base, temEvento: false })).toBe(false);
  });

  it('não mostra quando o app já está instalado', () => {
    expect(deveMostrarInstalacao({ ...base, jaInstalado: true })).toBe(false);
  });

  it('não mostra enquanto os 30 dias da dispensa não passaram', () => {
    const ate = calcularDispensaAte(AGORA);
    expect(deveMostrarInstalacao({ ...base, dispensadoAte: ate })).toBe(false);
    expect(deveMostrarInstalacao({ ...base, dispensadoAte: ate - 1 })).toBe(false);
  });

  it('mostra de novo exatamente no instante da dispensa e depois', () => {
    const ate = calcularDispensaAte(AGORA);
    expect(deveMostrarInstalacao({ ...base, agora: new Date(ate), dispensadoAte: ate })).toBe(true);
    expect(deveMostrarInstalacao({ ...base, agora: new Date(ate + DIA), dispensadoAte: ate })).toBe(
      true,
    );
  });

  it('valor guardado inválido (NaN ou infinito) conta como nunca dispensado', () => {
    expect(deveMostrarInstalacao({ ...base, dispensadoAte: Number.NaN })).toBe(true);
    expect(deveMostrarInstalacao({ ...base, dispensadoAte: Number.POSITIVE_INFINITY })).toBe(true);
  });
});

describe('dispensa guardada no aparelho', () => {
  it('guardarDispensa grava agora + 30 dias na chave própria', () => {
    const armazem = armazemFalso();
    vi.stubGlobal('localStorage', armazem);
    const ate = guardarDispensa(AGORA);
    expect(ate).toBe(calcularDispensaAte(AGORA));
    expect(armazem.dados.get(CHAVE_INSTALACAO_DISPENSADA)).toBe(String(ate));
    expect(lerDispensaAte()).toBe(ate);
  });

  it('sem valor guardado, ou com texto que não é número, a leitura dá null', () => {
    const armazem = armazemFalso();
    vi.stubGlobal('localStorage', armazem);
    expect(lerDispensaAte()).toBeNull();
    armazem.dados.set(CHAVE_INSTALACAO_DISPENSADA, 'depois de amanhã');
    expect(lerDispensaAte()).toBeNull();
    armazem.dados.set(CHAVE_INSTALACAO_DISPENSADA, '   ');
    expect(lerDispensaAte()).toBeNull();
  });

  it('armazenamento que lança exceção não quebra a leitura nem a gravação', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    });
    expect(lerDispensaAte()).toBeNull();
    expect(() => guardarDispensa(AGORA)).not.toThrow();
  });

  it('sem localStorage nenhum o módulo segue funcionando', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(lerDispensaAte()).toBeNull();
    expect(() => guardarDispensa(AGORA)).not.toThrow();
  });
});
