// The columns of the tweaks screen (2026-11-21): every tweak of the catalog is on the screen exactly once, and the advanced class is
// in the advanced column (it is the one that asks for the typed phrase), so nobody applies an advanced tweak thinking it is essential.
import { AJUSTES, AJUSTES_SEM_DESFAZER, CLASSE_AJUSTE } from '@glpi/shared';
import { describe, expect, it } from 'vitest';
import { CATEGORIAS } from './ajustes-categorias';

describe('CATEGORIAS', () => {
  it('cada ajuste do catálogo aparece na tela uma vez só', () => {
    const todos = CATEGORIAS.flatMap((c) => c.ids);
    expect([...todos].sort()).toEqual([...AJUSTES].sort());
    expect(new Set(todos).size).toBe(todos.length);
  });

  it('a classe avançada fica na coluna avançada e só ela', () => {
    for (const c of CATEGORIAS) {
      for (const id of c.ids) {
        expect(CLASSE_AJUSTE[id] === 'avancado', `${id} em ${c.titulo}`).toBe(c.avancada === true);
      }
    }
  });

  it('o que não tem desfazer fica só na coluna que avisa disso', () => {
    for (const c of CATEGORIAS) {
      for (const id of c.ids) {
        expect(AJUSTES_SEM_DESFAZER.includes(id), `${id} em ${c.titulo}`).toBe(c.semDesfazer === true);
      }
    }
    expect(CATEGORIAS.some((c) => c.semDesfazer && c.ids.includes('onedrive_remover'))).toBe(true);
  });

  it('as preferências de cada pessoa ficam na coluna de preferências', () => {
    const prefs = CATEGORIAS.find((c) => c.preferencias)?.ids ?? [];
    for (const id of ['tema_escuro', 'extensoes_mostrar', 'ocultos_mostrar', 'barra_alinhamento', 'mouse_aceleracao'] as const) {
      expect(prefs).toContain(id);
    }
  });
});
