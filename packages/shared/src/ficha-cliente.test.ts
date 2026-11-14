import { describe, expect, it } from 'vitest';
import { ACOES_AUDITORIA, CAMPOS_SENSIVEIS } from './auditoria.js';
import {
  LIMITES_FICHA,
  ROTULO_TIPO_ATIVO,
  TIPOS_ATIVO_FICHA,
  fichaSchema,
} from './ficha-cliente.js';
import { PERMISSOES, permissoesEfetivas } from './permissoes.js';

const vazia = {
  geral: {},
  contatos: [],
  ativos: [],
  extras: [],
};
const ativo = (extra: Record<string, unknown> = {}) => ({
  tipo: 'roteador',
  nome: 'Roteador da recepção',
  ...extra,
});

describe('o documento da ficha do cliente', () => {
  it('aceita uma ficha vazia e uma ficha completa', () => {
    expect(fichaSchema.safeParse(vazia).success).toBe(true);
    const completa = {
      atualizadoEm: '2026-11-07T12:00:00.000Z',
      geral: {
        inscricaoEstadual: 'ISENTO',
        telefonePrincipal: '(44) 3023-0236',
        horarioFuncionamento: '07h às 18h (seg a sex)',
        dataCadastro: '2026-10-13',
        tecnicoResponsavel: 'Cristiano',
      },
      contatos: [
        {
          funcao: 'Responsável financeiro',
          nome: 'Fernanda',
          telefone: '44 98837-9569',
          extras: [{ rotulo: 'Melhor horário', valor: 'de manhã' }],
        },
      ],
      ativos: [
        ativo({
          marcaModelo: 'HP',
          ipAcesso: '192.168.0.1',
          usuario: 'admin',
          senha: 'segredo',
          extras: [{ rotulo: 'Porta do painel', valor: '8443' }],
        }),
      ],
      extras: [{ rotulo: 'Tel. suporte do provedor', valor: '0800' }],
    };
    expect(fichaSchema.safeParse(completa).success).toBe(true);
  });

  it('aceita vários ativos do mesmo tipo (três roteadores)', () => {
    const r = fichaSchema.safeParse({
      ...vazia,
      ativos: [ativo({ nome: 'R1' }), ativo({ nome: 'R2' }), ativo({ nome: 'R3' })],
    });
    expect(r.success).toBe(true);
  });

  it('recusa tipo de ativo desconhecido e texto grande demais', () => {
    expect(
      fichaSchema.safeParse({ ...vazia, ativos: [ativo({ tipo: 'geladeira' })] }).success,
    ).toBe(false);
    expect(
      fichaSchema.safeParse({ ...vazia, ativos: [ativo({ nome: 'x'.repeat(301) })] }).success,
    ).toBe(false);
    expect(
      fichaSchema.safeParse({ ...vazia, ativos: [ativo({ observacoes: 'x'.repeat(2001) })] })
        .success,
    ).toBe(false);
  });

  it('recusa contato sem função, e e-mail que não é e-mail', () => {
    expect(fichaSchema.safeParse({ ...vazia, contatos: [{ funcao: '  ' }] }).success).toBe(false);
    expect(
      fichaSchema.safeParse({ ...vazia, contatos: [{ funcao: 'Dono', email: 'sem-arroba' }] })
        .success,
    ).toBe(false);
  });

  it('recusa passar dos limites de contatos, ativos e campos extras', () => {
    const contatos = Array.from({ length: LIMITES_FICHA.contatos + 1 }, () => ({ funcao: 'Dono' }));
    const ativos = Array.from({ length: LIMITES_FICHA.ativos + 1 }, () => ativo());
    const extras = Array.from({ length: LIMITES_FICHA.extras + 1 }, (_, i) => ({
      rotulo: `c${i}`,
      valor: 'v',
    }));
    expect(fichaSchema.safeParse({ ...vazia, contatos }).success).toBe(false);
    expect(fichaSchema.safeParse({ ...vazia, ativos }).success).toBe(false);
    expect(fichaSchema.safeParse({ ...vazia, extras }).success).toBe(false);
  });

  it('a senha: ausente mantém, null apaga, texto grava; texto vazio é recusado', () => {
    const r = (senha: unknown) =>
      fichaSchema.safeParse({ ...vazia, ativos: [ativo(senha === undefined ? {} : { senha })] });
    expect(r(undefined).success).toBe(true);
    expect(r(null).success).toBe(true);
    expect(r('abc').success).toBe(true);
    expect(r('').success).toBe(false);
  });

  it('o campo extra secreto segue a mesma regra do valor (ausente, null ou texto)', () => {
    const extras = (e: Record<string, unknown>) => ({
      ...vazia,
      extras: [{ rotulo: 'Senha do Wi-Fi', secreto: true, ...e }],
    });
    expect(fichaSchema.safeParse(extras({})).success).toBe(true);
    expect(fichaSchema.safeParse(extras({ valor: null })).success).toBe(true);
    expect(fichaSchema.safeParse(extras({ valor: 'wifi123' })).success).toBe(true);
  });

  it('o equipamento aceita unidade e setor (ids ou null); setor sem unidade é recusado', () => {
    const u = '3f8e6f5a-1c2b-4d3e-9a4b-5c6d7e8f9a0b';
    const st = '4a9f7a6b-2d3c-4e4f-8b5c-6d7e8f9a0b1c';
    const ok = (extra: Record<string, unknown>) =>
      fichaSchema.safeParse({ ...vazia, ativos: [ativo(extra)] }).success;
    expect(ok({ unidadeId: u, setorId: st })).toBe(true);
    expect(ok({ unidadeId: u })).toBe(true);
    expect(ok({ unidadeId: null, setorId: null })).toBe(true);
    expect(ok({})).toBe(true);
    expect(ok({ setorId: st })).toBe(false);
    expect(ok({ unidadeId: null, setorId: st })).toBe(false);
    expect(ok({ unidadeId: 'nao-e-uuid' })).toBe(false);
  });

  it('o local ausente fica ausente (quer dizer "manter"), e null quer dizer "limpar"', () => {
    const r = fichaSchema.parse({ ...vazia, ativos: [ativo({})] });
    expect(r.ativos[0]?.unidadeId).toBeUndefined();
    expect(r.ativos[0]?.setorId).toBeUndefined();
    const limpo = fichaSchema.parse({
      ...vazia,
      ativos: [ativo({ unidadeId: null, setorId: null })],
    });
    expect(limpo.ativos[0]?.unidadeId).toBeNull();
  });

  it('recusa campo desconhecido (documento estrito)', () => {
    expect(fichaSchema.safeParse({ ...vazia, qualquer: 1 }).success).toBe(false);
    expect(
      fichaSchema.safeParse({ ...vazia, ativos: [ativo({ senhaCifrada: 'x' })] }).success,
    ).toBe(false);
  });

  it('todo tipo de ativo tem rótulo', () => {
    for (const t of TIPOS_ATIVO_FICHA) expect(ROTULO_TIPO_ATIVO[t].length).toBeGreaterThan(0);
  });
});

describe('permissões e auditoria da ficha', () => {
  it('o técnico edita a ficha mas não vê senha; gestor e admin fazem as duas coisas', () => {
    const tecnico = permissoesEfetivas(['tecnico']);
    expect(tecnico).toContain('editar_ficha_cliente');
    expect(tecnico).not.toContain('ver_senhas_da_ficha');
    expect(permissoesEfetivas(['tecnico_amplo'])).toContain('editar_ficha_cliente');
    for (const perfil of ['gestor', 'admin'] as const) {
      const p = permissoesEfetivas([perfil]);
      expect(p).toContain('editar_ficha_cliente');
      expect(p).toContain('ver_senhas_da_ficha');
    }
    expect(permissoesEfetivas(['cliente'])).not.toContain('editar_ficha_cliente');
    expect(PERMISSOES).toContain('ver_senhas_da_ficha');
  });

  it('as ações da ficha existem na auditoria, e a senha vista é um campo sensível', () => {
    for (const a of [
      'ficha_alterada',
      'ficha_senha_vista',
      'ficha_exportada',
      'ficha_importada',
      'bling_conectado',
      'bling_consultado',
    ]) {
      expect(ACOES_AUDITORIA as readonly string[]).toContain(a);
    }
    expect(CAMPOS_SENSIVEIS as readonly string[]).toContain('ficha_senha');
  });
});
