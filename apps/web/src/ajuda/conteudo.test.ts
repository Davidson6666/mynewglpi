import { describe, expect, it } from 'vitest';
import { MENU_EQUIPE } from '@/lib/menu-equipe';
import { GRUPOS_DE_AJUDA, SECOES_DE_AJUDA, buscar, novidades } from './conteudo';

const dataValida = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
const porCaminho = (c: string) => SECOES_DE_AJUDA.find((s) => s.caminho === c);

describe('the content of the Help page', () => {
  it('has unique ids and a known group for each section', () => {
    const ids = SECOES_DE_AJUDA.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of SECOES_DE_AJUDA) expect(GRUPOS_DE_AJUDA, s.id).toContain(s.grupo);
  });

  it('fills the four blocks of every section', () => {
    for (const s of SECOES_DE_AJUDA) {
      expect(s.rotulo.length, s.id).toBeGreaterThan(2);
      expect(s.paraQueServe.length, `${s.id} paraQueServe`).toBeGreaterThan(20);
      expect(s.quemPode.length, `${s.id} quemPode`).toBeGreaterThan(20);
      expect(s.naTela.length, `${s.id} naTela`).toBeGreaterThan(0);
      for (const t of s.naTela) expect(t.length, `${s.id} naTela item`).toBeGreaterThan(5);
    }
  });

  it('keeps the changes dated and from the newest to the oldest', () => {
    for (const s of SECOES_DE_AJUDA) {
      for (const m of s.mudancas) {
        expect(dataValida(m.data), `${s.id} ${m.data}`).toBe(true);
        expect(m.texto.length, `${s.id} mudança`).toBeGreaterThan(15);
      }
      const datas = s.mudancas.map((m) => m.data);
      expect(datas, s.id).toEqual([...datas].sort().reverse());
    }
  });

  it('has a section for every item of the team menu (a new menu item without text fails here)', () => {
    for (const item of MENU_EQUIPE) {
      if (item.para === '/ajuda') continue;
      const s = porCaminho(item.para);
      expect(s, `no section for the menu item ${item.para}`).toBeDefined();
      expect(s?.permissoes, item.para).toEqual(item.permissoes);
    }
  });

  it('has a section for the places that are not in MENU_EQUIPE (views, account menu, emergency) and for the machine screen', () => {
    for (const c of ['/fila', '/painel', '/usuarios', '/configuracoes/expediente', '/configuracoes/agente', '/configuracoes/bling', '/convites', '/emergencia']) {
      expect(porCaminho(c), `no section for ${c}`).toBeDefined();
    }
    expect(SECOES_DE_AJUDA.find((s) => s.id === 'maquina')?.caminho).toBeNull();
  });
});

describe('novidades', () => {
  it('gives at most n changes, newest first', () => {
    const n = novidades(SECOES_DE_AJUDA, 8);
    expect(n.length).toBeGreaterThan(0);
    expect(n.length).toBeLessThanOrEqual(8);
    const datas = n.map((x) => x.mudanca.data);
    expect(datas).toEqual([...datas].sort().reverse());
  });

  it('breaks a tie by the order of the list', () => {
    const a = { id: 'a', rotulo: 'A', mudancas: [{ data: '2026-01-02', texto: 'primeira mudança de teste' }] };
    const b = { id: 'b', rotulo: 'B', mudancas: [{ data: '2026-01-02', texto: 'segunda mudança de teste' }] };
    const r = novidades([a, b] as never, 5);
    expect(r.map((x) => x.secao.id)).toEqual(['a', 'b']);
  });
});

describe('buscar', () => {
  it('finds a section by its name, ignoring case', () => {
    expect(buscar(SECOES_DE_AJUDA, 'LOTES').map((s) => s.id)).toContain('lotes');
  });

  it('finds accented text when the term has no accent', () => {
    expect(buscar(SECOES_DE_AJUDA, 'orcamento').length).toBeGreaterThan(0);
  });

  it('returns nothing for a term that is nowhere, and everything for an empty term', () => {
    expect(buscar(SECOES_DE_AJUDA, 'zzzz nada disso existe')).toEqual([]);
    expect(buscar(SECOES_DE_AJUDA, '   ')).toEqual(SECOES_DE_AJUDA);
  });

  it('does not match a section that has nothing about the term', () => {
    expect(buscar(SECOES_DE_AJUDA, 'lotes').map((s) => s.id)).not.toContain('expediente');
  });
});
