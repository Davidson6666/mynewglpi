// The route contract (docs/rotas.md): every route belongs to exactly one request-counter category,
// each category has its own counter per address, and a new access kind cannot be left without one.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CATEGORIAS_DE_LIMITE,
  categoriaDeLimite,
  type Acesso,
  type CategoriaDeLimite,
} from '../src/autorizacao.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste } from './helpers/app.js';
import { encerrarConexoes, limparBanco } from './helpers/db.js';

afterAll(encerrarConexoes);

describe('category of an access kind', () => {
  const casos: [Acesso, CategoriaDeLimite][] = [
    [{ tipo: 'publico' }, 'publico'],
    [{ tipo: 'agente' }, 'agente'],
    [{ tipo: 'autenticado' }, 'sessao'],
    [{ tipo: 'autenticado', cliente: true }, 'sessao'],
    [{ tipo: 'permissao', qualquer: ['ver_maquinas'] }, 'sessao'],
    [{ tipo: 'permissao', qualquer: ['ver_chamados'], cliente: true }, 'sessao'],
  ];
  it.each(casos)('%j -> %s', (acesso, categoria) => {
    expect(categoriaDeLimite(acesso)).toBe(categoria);
  });
});

describe('every registered route', () => {
  let t: AppTeste;
  beforeAll(async () => {
    t = await criarAppTeste();
  });
  afterAll(async () => {
    await t.app.close();
  });

  it('is in one of the known categories, and the agent and public ones are the ones expected', () => {
    const porCategoria = new Map<CategoriaDeLimite, string[]>();
    for (const r of t.app.rotasRegistradas) {
      const c = categoriaDeLimite(r.acesso);
      expect(CATEGORIAS_DE_LIMITE).toContain(c);
      porCategoria.set(c, [...(porCategoria.get(c) ?? []), `${r.metodo} ${r.url}`]);
    }
    // The machine agent's routes, exactly. A new route here is a decision, not an accident.
    expect((porCategoria.get('agente') ?? []).sort()).toEqual(
      [
        'POST /api/agente/batimento',
        'POST /api/agente/inventario',
        // Self-update (step 6): the offer, the file of the stable version and the report of the result.
        'GET /api/agente/acoes',
        'GET /api/agente/eu',
        // Who uses this computer (step 9): typed in the installer, sent by the service.
        'POST /api/agente/pessoas',
        // The portal of this computer (docs/acesso-pelo-pc.md): the agent asks for the link that opens it.
        'POST /api/agente/link-pc',
        'POST /api/agente/acoes/:id/resultado',
        // The msinfo32 file (.nfo) of an action of the agent (2026-10-30): raw gzip body, up to 64 MB.
        'POST /api/agente/acoes/:id/nfo',
        // The wallpaper picture of an action of the agent (2026-11-06): the agent downloads it, only for an action of its own machine.
        'GET /api/agente/acoes/:id/imagem',
        // The problems of the agent (diagnosis, 2026-11-15): fixed codes with the moment.
        'POST /api/agente/eventos',
        'GET /api/agente/atualizacao',
        'GET /api/agente/atualizacao/arquivo',
        'POST /api/agente/atualizacao/resultado',
      ].sort(),
    );
    // Enrollment is public (the machine has no token yet) and is limited like the other public routes.
    expect(porCategoria.get('publico')).toContain('POST /api/agente/registrar');
  });
});

describe('the counters are separate', () => {
  it('public traffic does not use up the session allowance, and the other way round', async () => {
    const t = await criarAppTeste();
    const limitado = await criarAppTeste({
      config: {
        LIMITE_PUBLICO_POR_MIN: 3,
        LIMITE_AUTENTICADO_POR_MIN: 4,
        LIMITE_AGENTE_POR_MIN: 5,
      },
    });
    try {
      await limparBanco();
      // The login is made on the other instance, so the limited one starts with empty counters.
      const { cookies } = await usuarioLogado(t.app, { perfis: ['gestor'] });
      const publicas: number[] = [];
      for (let i = 0; i < 5; i++) publicas.push((await get(limitado.app, '/api/saude')).statusCode);
      expect(publicas).toEqual([200, 200, 200, 429, 429]);
      // Public traffic is over its allowance; the session counter is untouched.
      const sessao: number[] = [];
      for (let i = 0; i < 5; i++) {
        sessao.push((await get(limitado.app, '/api/auth/sessao', cookies)).statusCode);
      }
      expect(sessao).toEqual([200, 200, 200, 200, 429]);
      // The public one is still over: the session traffic did not reset it.
      expect((await get(limitado.app, '/api/saude')).statusCode).toBe(429);
    } finally {
      await limitado.app.close();
      await t.app.close();
    }
  });
});
