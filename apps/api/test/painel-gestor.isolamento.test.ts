// MANDATORY isolation tests for the manager dashboard (stage 6): who may open it, and that the numbers never cover a customer the
// person cannot see (row level security decides, so a technician who was granted the screen sees only their portfolio).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, get, usuarioLogado, type AppTeste } from './helpers/app.js';
import { criarChamado, criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

let a: Awaited<ReturnType<typeof criarCliente>>;
let b: Awaited<ReturnType<typeof criarCliente>>;
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  await criarChamado(a, { titulo: 'Chamado visivel de A', urgenciaDeclarada: 'critica' });
  await criarChamado(b, {
    titulo: 'SEGREDO-DO-CLIENTE-B',
    descricao: 'DESCRICAO-SECRETA-B',
    urgenciaDeclarada: 'critica',
  });
  await owner.pool.query(
    `insert into chamado_eventos (chamado_id, cliente_id, tipo, dados)
     select id, cliente_id, 'comentario', '{"interno": true, "texto": "COMENTARIO-INTERNO"}' from chamados`,
  );
});

describe('quem abre o painel do gestor', () => {
  it('sem login é 401; cliente não recebe nada (404); técnico sem "ver relatórios" é 403', async () => {
    expect((await get(t.app, '/api/painel/gestor')).statusCode).toBe(401);
    const cliente = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const rc = await get(t.app, '/api/painel/gestor', cliente.cookies);
    expect(rc.statusCode).toBe(404);
    expect(rc.body).not.toMatch(/Chamado visivel|SEGREDO/);
    const tecnico = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
    const rt = await get(t.app, '/api/painel/gestor', tecnico.cookies);
    expect(rt.statusCode).toBe(403);
    expect(rt.body).not.toMatch(/Chamado visivel|SEGREDO/);
  });

  it('o gestor e o administrador abrem', async () => {
    for (const perfil of ['gestor', 'admin'] as const) {
      const u = await usuarioLogado(t.app, { perfis: [perfil] });
      expect((await get(t.app, '/api/painel/gestor', u.cookies)).statusCode, perfil).toBe(200);
    }
  });
});

describe('o que o painel cobre', () => {
  it('um técnico com a tela liberada vê SÓ a própria carteira: nada do cliente fora dela, em nenhuma lista', async () => {
    const tecnico = await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [a.id],
      individuais: [{ permissao: 'ver_relatorios', concedida: true }],
    });
    const r = await get(t.app, '/api/painel/gestor', tecnico.cookies);
    expect(r.statusCode).toBe(200);
    const p = r.json<{
      indicadores: { abertos: number };
      filaGeral: { titulo: string }[];
      saudePorCliente: { clienteId: string }[];
    }>();
    expect(p.indicadores.abertos).toBe(1);
    expect(p.filaGeral.map((l) => l.titulo)).toEqual(['Chamado visivel de A']);
    expect(p.saudePorCliente.map((s) => s.clienteId)).toEqual([a.id]);
    expect(r.body).not.toMatch(/SEGREDO-DO-CLIENTE-B|Advocacia B|DESCRICAO-SECRETA-B/);
  });

  it('a resposta nunca leva descrição, comentário (interno ou não) nem dado técnico, nem para o gestor que vê tudo', async () => {
    const gestor = await usuarioLogado(t.app, { perfis: ['gestor'] });
    const r = await get(t.app, '/api/painel/gestor', gestor.cookies);
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain('Chamado visivel de A');
    expect(r.body).not.toMatch(
      /DESCRICAO-SECRETA|COMENTARIO-INTERNO|Descrição de teste|anydesk|ipInterno/i,
    );
  });
});
