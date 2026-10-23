// Stage 5, step 3: the retention period of the inventory in the configuration (INVENTARIO_RETENCAO_DIAS).
// PROVISIONAL default of 1 year. Outside a test environment (NODE_ENV=test) the API does not start with less than
// 30 days: the minimum exists because the agent may deliver an inventory up to 8 days late (docs/retencao.md).
import {
  JANELA_ENTREGA_ATRASADA_DIAS,
  RETENCAO_INVENTARIO_MINIMO_DIAS,
  RETENCAO_INVENTARIO_PADRAO_DIAS,
} from '@glpi/shared';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { carregarConfig } from '../src/config.js';

const base = (extra: Record<string, string>) => ({
  ...process.env,
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  APP_URL: 'http://localhost:5173',
  ...extra,
});
const erro = (extra: Record<string, string>) => {
  try {
    carregarConfig(base(extra));
  } catch (e) {
    return (e as Error).message;
  }
  return null;
};

describe('INVENTARIO_RETENCAO_DIAS', () => {
  it('is provisional: one year when nothing is set', () => {
    const c = carregarConfig({
      ...base({ NODE_ENV: 'production' }),
      INVENTARIO_RETENCAO_DIAS: undefined,
    });
    expect(c.INVENTARIO_RETENCAO_DIAS).toBe(RETENCAO_INVENTARIO_PADRAO_DIAS);
    expect(RETENCAO_INVENTARIO_PADRAO_DIAS).toBe(365);
  });

  it('in production the API does not start with less than 30 days, and the message names only the variable', () => {
    for (const dias of ['29', '7', '1']) {
      const e = erro({ NODE_ENV: 'production', INVENTARIO_RETENCAO_DIAS: dias });
      expect(e, dias).toBe('Invalid environment configuration: INVENTARIO_RETENCAO_DIAS');
    }
  });

  it('in production 30 days and more are accepted', () => {
    for (const dias of ['30', '31', '365', '36500']) {
      expect(erro({ NODE_ENV: 'production', INVENTARIO_RETENCAO_DIAS: dias }), dias).toBeNull();
    }
  });

  it('development counts as "not test": it needs 30 days too', () => {
    expect(erro({ NODE_ENV: 'development', INVENTARIO_RETENCAO_DIAS: '7' })).toContain(
      'INVENTARIO_RETENCAO_DIAS',
    );
    expect(erro({ NODE_ENV: 'development', INVENTARIO_RETENCAO_DIAS: '30' })).toBeNull();
  });

  it('only a test environment (the explicit variable NODE_ENV=test) accepts a short period', () => {
    expect(erro({ NODE_ENV: 'test', INVENTARIO_RETENCAO_DIAS: '1' })).toBeNull();
    expect(
      carregarConfig(base({ NODE_ENV: 'test', INVENTARIO_RETENCAO_DIAS: '2' }))
        .INVENTARIO_RETENCAO_DIAS,
    ).toBe(2);
  });

  it('refuses a value that is not a whole number from 1 to 36500, in any environment', () => {
    for (const ambiente of ['test', 'production']) {
      for (const dias of ['0', '-1', 'abc', '1.5', '36501']) {
        expect(
          erro({ NODE_ENV: ambiente, INVENTARIO_RETENCAO_DIAS: dias }),
          `${ambiente} ${dias}`,
        ).toContain('INVENTARIO_RETENCAO_DIAS');
      }
    }
  });
});

describe('why the minimum exists', () => {
  it('is bigger than the agent late-delivery window (8 days) with a margin, and the documents say why', () => {
    expect(JANELA_ENTREGA_ATRASADA_DIAS).toBe(8);
    expect(RETENCAO_INVENTARIO_MINIMO_DIAS).toBeGreaterThan(JANELA_ENTREGA_ATRASADA_DIAS * 2);
    const doc = (p: string) =>
      readFileSync(fileURLToPath(new URL(`../../../${p}`, import.meta.url)), 'utf8');
    for (const arquivo of ['docs/retencao.md', 'docs/etapa-5.md']) {
      const texto = doc(arquivo);
      expect(texto, arquivo).toMatch(/janela de 8 dias/);
      expect(texto, arquivo).toMatch(/30 dias/);
    }
    expect(doc('.env.example')).toMatch(/INVENTARIO_RETENCAO_DIAS=365/);
    expect(doc('.env.example')).toMatch(/8 days late/);
  });

  it('the agent window in the contract is the same number', () => {
    const contrato = readFileSync(
      fileURLToPath(new URL('../../../docs/agente-contrato.md', import.meta.url)),
      'utf8',
    );
    expect(contrato).toMatch(/8 dias no passado/);
  });
});
