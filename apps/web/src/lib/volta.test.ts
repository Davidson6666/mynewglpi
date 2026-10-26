import { describe, expect, it } from 'vitest';
import { caminhoInternoSeguro } from './volta';

describe('caminhoInternoSeguro', () => {
  it('keeps a path inside the app', () => {
    expect(caminhoInternoSeguro('/meus-chamados/abc')).toBe('/meus-chamados/abc');
    expect(caminhoInternoSeguro('/meus-chamados/abc?x=1')).toBe('/meus-chamados/abc?x=1');
    // The desktop shortcut sends the machine in the address, and it must survive the login.
    expect(
      caminhoInternoSeguro('/meus-chamados/novo?maquina=1c337c5b-789d-4b2f-8bfe-784851aba397'),
    ).toBe('/meus-chamados/novo?maquina=1c337c5b-789d-4b2f-8bfe-784851aba397');
  });

  it.each([
    ['//evil.com'],
    ['/\\evil.com'],
    ['\\evil.com'],
    ['https://evil.com'],
    ['javascript:alert(1)'],
    ['/a\r\nLocation: x'],
    ['/a\nb'],
    ['/a\rb'],
    ['/a\tb'],
    ['/a b'],
    ['/a\u0000b'],
    [''],
    ['meus-chamados'],
  ])('falls back to "/" for %j', (volta) => {
    expect(caminhoInternoSeguro(volta)).toBe('/');
  });

  it('falls back to "/" when there is no parameter', () => {
    expect(caminhoInternoSeguro(null)).toBe('/');
  });

  it('falls back to "/" for a path longer than 300 characters', () => {
    expect(caminhoInternoSeguro(`/${'a'.repeat(300)}`)).toBe('/');
    expect(caminhoInternoSeguro(`/${'a'.repeat(299)}`)).toHaveLength(300);
  });
});
