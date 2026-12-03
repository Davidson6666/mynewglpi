// Mass-drop fleet alerts (docs/superpowers/specs/2026-11-28-operacao-da-frota-design.md, section 2). Boundaries come from the spec:
// general >= 10 machines and >= 20%; per customer >= 5 machines and >= 80%.
import { describe, expect, it } from 'vitest';
import { decidirQuedaEmMassa, textoDoAlerta, TODOS, type AmostraDaFrota } from './alertas-frota.js';

const amostra = (online: Record<string, number>): AmostraDaFrota => ({ agora: '2026-12-03T12:00:00Z', online });
const nomes = { 'cli-a': 'Hospital Alfa', 'cli-b': 'Escritório Beta' };

describe('decidirQuedaEmMassa', () => {
  it('does not alert for a 30% drop of only 3 machines', () => {
    expect(decidirQuedaEmMassa(amostra({ [TODOS]: 10 }), amostra({ [TODOS]: 7 }), nomes)).toEqual([]);
  });

  it('does not alert for 5 machines even at 25%', () => {
    expect(decidirQuedaEmMassa(amostra({ [TODOS]: 20 }), amostra({ [TODOS]: 15 }), nomes)).toEqual([]);
  });

  it('alerts the whole fleet at 11 of 50 (22%)', () => {
    expect(decidirQuedaEmMassa(amostra({ [TODOS]: 50 }), amostra({ [TODOS]: 39 }), nomes)).toEqual([
      { chave: 'geral', tipo: 'geral', estavamOnline: 50, pararam: 11, percentual: 22 },
    ]);
  });

  it('alerts at the exact limit: 10 of 50 (20%)', () => {
    const r = decidirQuedaEmMassa(amostra({ [TODOS]: 50 }), amostra({ [TODOS]: 40 }), nomes);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ tipo: 'geral', pararam: 10, percentual: 20 });
  });

  it('does not alert when the fleet grew', () => {
    expect(decidirQuedaEmMassa(amostra({ [TODOS]: 50 }), amostra({ [TODOS]: 60 }), nomes)).toEqual([]);
  });

  it('alerts a customer that lost 5 of 5, with its name', () => {
    expect(decidirQuedaEmMassa(amostra({ 'cli-a': 5 }), amostra({ 'cli-a': 0 }), nomes)).toEqual([
      { chave: 'cliente:cli-a', tipo: 'cliente', clienteNome: 'Hospital Alfa', estavamOnline: 5, pararam: 5, percentual: 100 },
    ]);
  });

  it('alerts a customer at the exact 80% limit and not at 60%', () => {
    expect(decidirQuedaEmMassa(amostra({ 'cli-a': 10 }), amostra({ 'cli-a': 2 }), nomes)).toHaveLength(1);
    expect(decidirQuedaEmMassa(amostra({ 'cli-a': 10 }), amostra({ 'cli-a': 3 }), nomes)).toEqual([]);
  });

  it('does not alert a customer with only 4 machines gone', () => {
    expect(decidirQuedaEmMassa(amostra({ 'cli-a': 4 }), amostra({ 'cli-a': 0 }), nomes)).toEqual([]);
  });

  it('treats a customer missing from the new sample as zero online', () => {
    expect(decidirQuedaEmMassa(amostra({ 'cli-a': 6 }), amostra({}), nomes)).toHaveLength(1);
  });

  it('does nothing and does not divide by zero with an empty past', () => {
    expect(decidirQuedaEmMassa(amostra({ [TODOS]: 0 }), amostra({ [TODOS]: 0 }), nomes)).toEqual([]);
    expect(decidirQuedaEmMassa(amostra({}), amostra({}), nomes)).toEqual([]);
  });

  it('returns the fleet alert and the customer alert together', () => {
    const r = decidirQuedaEmMassa(amostra({ [TODOS]: 20, 'cli-a': 10 }), amostra({ [TODOS]: 8, 'cli-a': 1 }), nomes);
    expect(r.map((a) => a.chave)).toEqual(['geral', 'cliente:cli-a']);
  });
});

describe('textoDoAlerta', () => {
  it('writes the fleet alert with counts, percent and link only', () => {
    const t = textoDoAlerta({ chave: 'geral', tipo: 'geral', estavamOnline: 50, pararam: 11, percentual: 22 }, 'https://x.test');
    expect(t).toBe(
      'Queda na frota: 11 de 50 máquinas pararam de responder em 15 min (22,0%).\nhttps://x.test/frota',
    );
  });

  it('writes the customer alert with the name exactly as given', () => {
    const t = textoDoAlerta(
      { chave: 'cliente:cli-a', tipo: 'cliente', clienteNome: 'A&B <Ltda>', estavamOnline: 5, pararam: 5, percentual: 100 },
      'https://x.test',
    );
    expect(t).toBe(
      'Queda no cliente A&B <Ltda>: 5 de 5 máquinas pararam de responder em 15 min (100,0%).\nhttps://x.test/frota',
    );
  });
});
