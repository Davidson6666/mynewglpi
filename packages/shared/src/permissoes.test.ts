import { describe, expect, it } from 'vitest';
import {
  DEFINICAO_PERFIS,
  PERFIS,
  PERMISSOES,
  PERMISSOES_SO_POR_VINCULO,
  contemTodas,
  permissoesEfetivas,
} from './permissoes.js';
import { visaoInicial, visoesDisponiveis } from './visoes.js';

describe('permissoesEfetivas', () => {
  it('unions permissions of multiple profiles', () => {
    const p = permissoesEfetivas(['tecnico', 'cliente']);
    expect(p).toContain('conectar_remoto');
    expect(p).toContain('abrir_chamados');
    expect(p).not.toContain('ver_relatorios');
  });

  it('adds individual grants to profile permissions', () => {
    const p = permissoesEfetivas(['tecnico'], [{ permissao: 'ver_relatorios', concedida: true }]);
    expect(p).toContain('ver_relatorios');
    expect(p).toContain('atender_chamados');
  });

  it('individual revocation wins over the profile', () => {
    const p = permissoesEfetivas(['tecnico'], [{ permissao: 'conectar_remoto', concedida: false }]);
    expect(p).not.toContain('conectar_remoto');
  });

  it('revocation wins even if the same permission is also granted individually', () => {
    const p = permissoesEfetivas(
      ['admin'],
      [
        { permissao: 'ver_auditoria', concedida: true },
        { permissao: 'ver_auditoria', concedida: false },
      ],
    );
    expect(p).not.toContain('ver_auditoria');
  });

  it('returns permissions in canonical order without duplicates', () => {
    const p = permissoesEfetivas(['admin', 'gestor']);
    expect(p).toEqual(PERMISSOES.filter((x) => !PERMISSOES_SO_POR_VINCULO.includes(x)));
  });
});

describe('initial profiles', () => {
  it('admin has every permission except the link-only ones', () => {
    expect(permissoesEfetivas(['admin'])).toEqual(
      PERMISSOES.filter((x) => !PERMISSOES_SO_POR_VINCULO.includes(x)),
    );
  });

  it('gestor has everything except user and settings management', () => {
    const p = permissoesEfetivas(['gestor']);
    expect(p).not.toContain('gerenciar_usuarios');
    expect(p).not.toContain('gerenciar_configuracoes');
    expect(p).toContain('convidar_usuarios');
    expect(p).toContain('ver_auditoria');
    expect(p).toContain('ver_sessoes_remotas_todas');
  });

  it('tecnico sees only own remote sessions and only portfolio customers', () => {
    const p = permissoesEfetivas(['tecnico']);
    expect(p).toContain('ver_sessoes_remotas');
    expect(p).not.toContain('ver_sessoes_remotas_todas');
    expect(p).toContain('ver_clientes_carteira');
    expect(p).not.toContain('ver_todos_clientes');
  });

  it('tecnico_amplo equals tecnico plus ver_todos_clientes', () => {
    const tecnico = permissoesEfetivas(['tecnico']);
    const amplo = permissoesEfetivas(['tecnico_amplo']);
    expect(amplo.filter((p) => !tecnico.includes(p))).toEqual(['ver_todos_clientes']);
  });

  it('cliente cannot manage, invite or connect', () => {
    const p = permissoesEfetivas(['cliente']);
    expect(p).toEqual(['ver_chamados', 'abrir_chamados', 'ver_maquinas']);
  });
});

describe('contemTodas', () => {
  it('blocks a gestor from granting the admin profile', () => {
    expect(contemTodas(permissoesEfetivas(['gestor']), DEFINICAO_PERFIS.admin.permissoes)).toBe(
      false,
    );
    expect(contemTodas(permissoesEfetivas(['gestor']), DEFINICAO_PERFIS.tecnico.permissoes)).toBe(
      true,
    );
  });
});

describe('home view per profile (criterion 12)', () => {
  const esperado = {
    admin: 'usuarios',
    gestor: 'painel',
    tecnico: 'fila',
    tecnico_amplo: 'fila',
    cliente: 'meus_chamados',
  } as const;

  for (const perfil of PERFIS) {
    it(`${perfil} lands on ${esperado[perfil]}`, () => {
      const tipo = DEFINICAO_PERFIS[perfil].tipo;
      expect(visaoInicial(tipo, permissoesEfetivas([perfil]))).toBe(esperado[perfil]);
    });
  }

  it('gestor can switch between painel and fila', () => {
    expect(visoesDisponiveis('equipe', permissoesEfetivas(['gestor']))).toEqual(['painel', 'fila']);
  });

  it('tecnico has a single view and no switch', () => {
    expect(visoesDisponiveis('equipe', permissoesEfetivas(['tecnico']))).toEqual(['fila']);
  });

  it('a customer user never gets team views, even with extra permissions', () => {
    expect(visoesDisponiveis('cliente', permissoesEfetivas(['admin']))).toEqual(['meus_chamados']);
  });
});

describe('stage 2 profiles (docs/etapa-2.md)', () => {
  it('tecnico keeps stage 1 permissions and edits only operational machine data', () => {
    expect(permissoesEfetivas(['tecnico'])).toEqual([
      'ver_chamados',
      'atender_chamados',
      'abrir_chamados',
      'ver_clientes_carteira',
      'ver_maquinas',
      'conectar_remoto',
      'ver_sessoes_remotas',
      'editar_maquinas',
      'fazer_orcamentos', // 2026-11-05, approved by the David
      'editar_ficha_cliente', // 2026-11-07, approved by the David (no passwords: ver_senhas_da_ficha is admin and manager only)
    ]);
  });

  it('tecnico does not register customers or machines, import or manage portfolios', () => {
    const p = permissoesEfetivas(['tecnico_amplo']);
    for (const negada of [
      'cadastrar_clientes',
      'cadastrar_maquinas',
      'importar_cadastros',
      'gerenciar_carteira',
    ] as const) {
      expect(p).not.toContain(negada);
    }
  });

  it('gestor has every stage 2 permission', () => {
    const p = permissoesEfetivas(['gestor']);
    for (const ok of [
      'cadastrar_clientes',
      'editar_maquinas',
      'cadastrar_maquinas',
      'importar_cadastros',
      'gerenciar_carteira',
    ] as const) {
      expect(p).toContain(ok);
    }
  });

  it('gerenciar_equipe_cliente comes only from the customer-manager link (stage 4)', () => {
    for (const perfil of PERFIS) {
      expect(permissoesEfetivas([perfil])).not.toContain('gerenciar_equipe_cliente');
    }
    expect(
      permissoesEfetivas(['cliente'], [{ permissao: 'gerenciar_equipe_cliente', concedida: true }]),
    ).not.toContain('gerenciar_equipe_cliente');
    expect(permissoesEfetivas(['cliente'], [], true)).toContain('gerenciar_equipe_cliente');
  });

  it('LGPD requests are handled by gestor and admin only', () => {
    expect(permissoesEfetivas(['admin'])).toContain('atender_solicitacoes_lgpd');
    expect(permissoesEfetivas(['gestor'])).toContain('atender_solicitacoes_lgpd');
    for (const p of ['tecnico', 'tecnico_amplo', 'cliente'] as const) {
      expect(permissoesEfetivas([p])).not.toContain('atender_solicitacoes_lgpd');
    }
  });
});
