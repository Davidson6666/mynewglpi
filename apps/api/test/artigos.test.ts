// Stage 6 (docs/etapa-6.md, "Base de conhecimento"; D5): create, edit with versions, from a ticket, review, publish (who, and what a public
// article may not hold), archive, and the customers' search in the portal (only public articles, never an internal one).
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { artigoVersoes, artigos, chamados, maquinas } from '../src/db/schema.js';
import {
  ORIGEM,
  criarAppTeste,
  get,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

let gestor: Cookies;
let tecnico: Awaited<ReturnType<typeof usuarioLogado>>;
let a: Awaited<ReturnType<typeof criarCliente>>;
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital Exemplo');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnico = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
});

function pedir(cookies: Cookies, metodo: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) {
  return t.app.inject({
    method: metodo,
    url,
    cookies,
    headers: { origin: ORIGEM },
    ...(payload ? { payload } : {}),
  });
}

async function criar(cookies: Cookies, extra: object = {}) {
  const r = await pedir(cookies, 'POST', '/api/artigos', {
    titulo: 'Impressora não imprime',
    corpo: 'Reinicie o serviço de impressão e limpe a fila.',
    ...extra,
  });
  expect(r.statusCode, r.body.slice(0, 300)).toBe(201);
  return r.json<{
    id: string;
    titulo: string;
    responsavel: string;
    visibilidade: string;
    versoes: unknown[];
  }>();
}

const clienteDoPortal = async (c: typeof a = a) =>
  usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [c.id],
    unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
  });

describe('criar e editar', () => {
  it('o técnico cria um artigo interno, ele é o responsável, e cada edição guarda a versão anterior', async () => {
    const x = await criar(tecnico.cookies);
    expect(x).toMatchObject({ visibilidade: 'interno', responsavel: 'Usuário Teste', versoes: [] });
    const r1 = await pedir(tecnico.cookies, 'PATCH', `/api/artigos/${x.id}`, {
      titulo: 'Impressora parada',
      corpo: 'Texto novo',
    });
    expect(r1.statusCode).toBe(200);
    await pedir(tecnico.cookies, 'PATCH', `/api/artigos/${x.id}`, { corpo: 'Texto mais novo' });
    const d = (await get(t.app, `/api/artigos/${x.id}`, tecnico.cookies)).json<{
      titulo: string;
      versoes: { versao: number; titulo: string }[];
    }>();
    expect(d.titulo).toBe('Impressora parada');
    expect(d.versoes.map((v) => [v.versao, v.titulo])).toEqual([
      [2, 'Impressora parada'],
      [1, 'Impressora não imprime'],
    ]);
    const guardadas = await owner.db
      .select()
      .from(artigoVersoes)
      .where(eq(artigoVersoes.artigoId, x.id));
    expect(guardadas.map((v) => v.corpo).sort()).toEqual([
      'Reinicie o serviço de impressão e limpe a fila.',
      'Texto novo',
    ]);
    // Changing only the category or the model keeps no new version (the text did not change).
    await pedir(tecnico.cookies, 'PATCH', `/api/artigos/${x.id}`, { modeloEquipamento: 'HP M404' });
    expect(
      await owner.db.select().from(artigoVersoes).where(eq(artigoVersoes.artigoId, x.id)),
    ).toHaveLength(2);
  });

  it('recusa título curto, texto grande demais e campo que não existe (400, em português)', async () => {
    for (const ruim of [
      { titulo: 'ab', corpo: 'x' },
      { titulo: 'Título bom', corpo: 'x'.repeat(20_001) },
      { titulo: 'Título bom', corpo: 'x', visibilidade: 'publico' },
    ]) {
      const r = await pedir(tecnico.cookies, 'POST', '/api/artigos', ruim);
      expect(r.statusCode).toBe(400);
      expect(r.body).not.toMatch(/Too (small|big)|expected/i);
    }
  });

  it('o texto é guardado como texto: nada de HTML vira marca, e a visibilidade nunca muda numa edição', async () => {
    const x = await criar(tecnico.cookies, { corpo: '<script>alert(1)</script>' });
    const [linha] = await owner.db.select().from(artigos).where(eq(artigos.id, x.id));
    expect(linha!.corpo).toBe('<script>alert(1)</script>');
    const r = await pedir(tecnico.cookies, 'PATCH', `/api/artigos/${x.id}`, {
      visibilidade: 'publico',
    });
    expect(r.statusCode).toBe(400);
  });
});

describe('criar a partir de um chamado', () => {
  it('o resumo da solução vira um rascunho interno do cliente do chamado, com o vínculo, e pedir de novo devolve o mesmo', async () => {
    const c = await criarChamado(a, { titulo: 'Rede caiu no caixa' });
    await owner.db
      .update(chamados)
      .set({ resumoSolucao: 'Troquei o cabo do switch.' })
      .where(eq(chamados.id, c.id));
    const r = await pedir(tecnico.cookies, 'POST', `/api/chamados/${c.id}/artigo`);
    expect(r.statusCode).toBe(201);
    const { id, jaExistia } = r.json<{ id: string; jaExistia: boolean }>();
    expect(jaExistia).toBe(false);
    const d = (await get(t.app, `/api/artigos/${id}`, tecnico.cookies)).json<{
      titulo: string;
      corpo: string;
      visibilidade: string;
      clienteId: string;
      chamadoOrigemId: string;
      chamadoOrigemNumero: string;
    }>();
    expect(d).toMatchObject({
      titulo: 'Rede caiu no caixa',
      corpo: 'Troquei o cabo do switch.',
      visibilidade: 'interno',
      clienteId: a.id,
      chamadoOrigemId: c.id,
      chamadoOrigemNumero: `${a.codigoCliente}-${c.numero}`,
    });
    const de_novo = await pedir(tecnico.cookies, 'POST', `/api/chamados/${c.id}/artigo`);
    expect(de_novo.statusCode).toBe(200);
    expect(de_novo.json()).toEqual({ id, jaExistia: true });
    expect(await owner.db.select().from(artigos)).toHaveLength(1);
  });

  it('um chamado sem resumo da solução não vira artigo (409), e um chamado que a pessoa não vê é 404', async () => {
    const c = await criarChamado(a);
    const r = await pedir(tecnico.cookies, 'POST', `/api/chamados/${c.id}/artigo`);
    expect(r.statusCode).toBe(409);
    expect(r.body).toContain('resumo da solução');
    const outro = await criarCliente('Advocacia B');
    const doOutro = await criarChamado(outro, { titulo: 'x' });
    await owner.db
      .update(chamados)
      .set({ resumoSolucao: 'segredo' })
      .where(eq(chamados.id, doOutro.id));
    expect(
      (await pedir(tecnico.cookies, 'POST', `/api/chamados/${doOutro.id}/artigo`)).statusCode,
    ).toBe(404);
  });
});

describe('revisar, arquivar e a revisão a cada seis meses', () => {
  it('um artigo sem revisão há mais de seis meses aparece "para revisar"; revisar zera a conta', async () => {
    const velho = await criar(tecnico.cookies, { titulo: 'Artigo antigo' });
    const novo = await criar(tecnico.cookies, { titulo: 'Artigo novo' });
    await owner.pool.query(
      `update artigos set criado_em = now() - interval '8 months', revisado_em = null where id = $1`,
      [velho.id],
    );
    const lista = (await get(t.app, '/api/artigos?paraRevisar=true', tecnico.cookies)).json<
      { id: string; paraRevisar: boolean }[]
    >();
    expect(lista.map((l) => l.id)).toEqual([velho.id]);
    expect(lista[0]!.paraRevisar).toBe(true);
    const r = await pedir(tecnico.cookies, 'POST', `/api/artigos/${velho.id}/revisar`);
    expect(r.statusCode).toBe(200);
    expect(r.json<{ paraRevisar: boolean; revisadoPor: string }>()).toMatchObject({
      paraRevisar: false,
      revisadoPor: 'Usuário Teste',
    });
    expect((await get(t.app, '/api/artigos?paraRevisar=true', tecnico.cookies)).json()).toEqual([]);
    void novo;
  });

  it('arquivar tira da lista (a menos que se peça os arquivados) e restaurar traz de volta; nada é apagado', async () => {
    const x = await criar(tecnico.cookies);
    expect((await pedir(tecnico.cookies, 'POST', `/api/artigos/${x.id}/arquivar`)).statusCode).toBe(
      200,
    );
    expect((await get(t.app, '/api/artigos', tecnico.cookies)).json()).toEqual([]);
    expect((await get(t.app, '/api/artigos?arquivados=true', tecnico.cookies)).json()).toHaveLength(
      1,
    );
    await pedir(tecnico.cookies, 'POST', `/api/artigos/${x.id}/restaurar`);
    expect((await get(t.app, '/api/artigos', tecnico.cookies)).json()).toHaveLength(1);
    expect(await owner.db.select().from(artigos)).toHaveLength(1);
  });

  it('a busca da equipe acha por título ou texto, com todas as palavras, sem caso e sem tratar % e _ como curinga', async () => {
    await criar(tecnico.cookies, { titulo: 'Impressora HP', corpo: 'limpar a fila de impressão' });
    await criar(tecnico.cookies, { titulo: 'Wi-Fi lento', corpo: 'trocar o canal do roteador' });
    const busca = async (q: string) =>
      (await get(t.app, `/api/artigos?busca=${encodeURIComponent(q)}`, tecnico.cookies)).json<
        { titulo: string }[]
      >();
    expect((await busca('impressora fila')).map((x) => x.titulo)).toEqual(['Impressora HP']);
    expect((await busca('ROTEADOR')).map((x) => x.titulo)).toEqual(['Wi-Fi lento']);
    expect(await busca('impressora roteador')).toEqual([]);
    expect(await busca('%')).toEqual([]);
    expect(await busca('_')).toEqual([]);
  });
});

describe('publicar', () => {
  it('só quem tem permissão para publicar publica; o artigo vira genérico e revisado, e o técnico não mexe mais nele', async () => {
    const x = await criar(tecnico.cookies, { clienteId: a.id });
    const nao = await pedir(tecnico.cookies, 'POST', `/api/artigos/${x.id}/publicar`);
    expect(nao.statusCode).toBe(403);
    const r = await pedir(gestor, 'POST', `/api/artigos/${x.id}/publicar`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ visibilidade: 'publico', clienteId: null, cliente: null });
    expect(r.json<{ revisadoPor: string; publicadoEm: string }>().revisadoPor).toBeTruthy();
    expect(r.json<{ publicadoEm: string }>().publicadoEm).toBeTruthy();
    const edicao = await pedir(tecnico.cookies, 'PATCH', `/api/artigos/${x.id}`, {
      corpo: 'outro texto',
    });
    expect(edicao.statusCode).toBe(403);
    expect(
      (await pedir(tecnico.cookies, 'POST', `/api/artigos/${x.id}/despublicar`)).statusCode,
    ).toBe(403);
    expect((await pedir(gestor, 'POST', `/api/artigos/${x.id}/despublicar`)).json()).toMatchObject({
      visibilidade: 'interno',
    });
  });

  describe('o que um artigo público não pode ter (critério 9)', () => {
    const casos: [string, string, string][] = [
      [
        'o nome de um cliente',
        'Se o Hospital Exemplo reclamar, reinicie o roteador.',
        'o nome ou o código de um cliente',
      ],
      [
        'o código de um cliente',
        'Chamados do cliente CODIGOTESTE são frequentes.',
        'o nome ou o código de um cliente',
      ],
      [
        'o endereço de um cliente',
        'Vá até a Rua das Acácias, 1500, sala 3.',
        'o endereço de um cliente',
      ],
      ['um IP', 'Acesse o roteador em 192.168.1.1 e entre.', 'um endereço de rede (IP)'],
      [
        'um IPv6',
        'Use o endereço 2001:db8:85a3:0:0:8a2e:370:7334 na interface.',
        'um endereço de rede (IP)',
      ],
      [
        'um ID do AnyDesk',
        'O ID do AnyDesk dele é 123 456 789 e a conexão cai.',
        'um ID do AnyDesk',
      ],
      ['o ID de uma máquina cadastrada', 'Conecte no 987654321 para ajudar.', 'um ID do AnyDesk'],
      ['uma senha', 'Entre com a senha: Verao2026! e troque depois.', 'uma senha'],
      ['uma senha em inglês', 'password=hunter22 funciona', 'uma senha'],
    ];
    for (const [nome, corpo, motivo] of casos) {
      it(`recusa ${nome}, diz só o TIPO do problema e não repete o texto`, async () => {
        await owner.pool.query(
          `update clientes set codigo_cliente = 'CODIGOTESTE', endereco = 'Rua das Acácias, 1500, sala 3' where id = $1`,
          [a.id],
        );
        await criarMaquina(a, { anydeskId: '987 654 321' });
        const x = await criar(tecnico.cookies, { corpo });
        const r = await pedir(gestor, 'POST', `/api/artigos/${x.id}/publicar`);
        expect(r.statusCode, corpo).toBe(422);
        expect(r.body).toContain(motivo);
        for (const trecho of [
          '192.168.1.1',
          '123 456 789',
          'Verao2026',
          'hunter22',
          'Hospital Exemplo',
          'Acácias',
          '987654321',
        ]) {
          expect(r.body, trecho).not.toContain(trecho);
        }
        const [linha] = await owner.db.select().from(artigos).where(eq(artigos.id, x.id));
        expect(linha!.visibilidade).toBe('interno');
      });
    }

    it('aceita texto comum: número de versão do Windows, "a senha do usuário" sem valor e passos de configuração', async () => {
      const x = await criar(tecnico.cookies, {
        titulo: 'Windows não atualiza',
        corpo:
          'Na versão 10.0.19045.1234, peça ao usuário a senha dele e rode o Windows Update. Use a porta 3389 e o canal 11.',
      });
      const r = await pedir(gestor, 'POST', `/api/artigos/${x.id}/publicar`);
      expect(r.statusCode, r.body).toBe(200);
    });

    it('o título também é conferido, e uma edição de quem publica também (o banco confere de novo)', async () => {
      const x = await criar(tecnico.cookies, { titulo: 'Hospital Exemplo sem rede' });
      expect((await pedir(gestor, 'POST', `/api/artigos/${x.id}/publicar`)).statusCode).toBe(422);
      const y = await criar(tecnico.cookies, {
        titulo: 'Wi-Fi lento',
        corpo: 'Reinicie o roteador.',
      });
      expect((await pedir(gestor, 'POST', `/api/artigos/${y.id}/publicar`)).statusCode).toBe(200);
      const edicao = await pedir(gestor, 'PATCH', `/api/artigos/${y.id}`, {
        corpo: 'O IP é 10.0.0.5',
      });
      expect(edicao.statusCode).toBe(422);
      const [linha] = await owner.db.select().from(artigos).where(eq(artigos.id, y.id));
      expect(linha!.corpo).toBe('Reinicie o roteador.');
    });

    it('o próprio banco recusa um artigo público com texto proibido, mesmo inserido pelo dono das tabelas', async () => {
      const [u] = await owner.db.select({ id: artigos.responsavelId }).from(artigos).limit(1);
      void u;
      const { rows } = await owner.pool.query(`select id from usuarios limit 1`);
      let erro = '';
      try {
        await owner.pool.query(
          `insert into artigos (titulo, corpo, visibilidade, responsavel_id, revisado_em, revisado_por_id, publicado_em)
           values ('Titulo ok', 'IP 10.1.2.3', 'publico', $1, now(), $1, now())`,
          [rows[0].id],
        );
      } catch (e) {
        erro = (e as Error).message;
      }
      expect(erro).toContain('artigo_conteudo_proibido');
    });
  });
});

describe('o portal sugere só artigos públicos (critério 8)', () => {
  async function publicar(titulo: string, corpo: string) {
    const x = await criar(tecnico.cookies, { titulo, corpo });
    expect((await pedir(gestor, 'POST', `/api/artigos/${x.id}/publicar`)).statusCode).toBe(200);
    return x.id;
  }

  it('o cliente acha o artigo público pelo título ou pelo texto; o interno não aparece, nem pelo título exato', async () => {
    const publico = await publicar('Impressora não imprime', 'Reinicie o serviço de impressão.');
    await criar(tecnico.cookies, {
      titulo: 'Segredo interno do roteador',
      corpo: 'Senha do painel fica no cofre.',
    });
    const cliente = await clienteDoPortal();
    const busca = async (q: string) =>
      (await get(t.app, `/api/portal/artigos?q=${encodeURIComponent(q)}`, cliente.cookies)).json<
        { id: string; titulo: string; trecho: string }[]
      >();
    expect((await busca('impressora')).map((x) => x.id)).toEqual([publico]);
    expect((await busca('serviço impressão')).map((x) => x.id)).toEqual([publico]);
    expect(await busca('Segredo interno do roteador')).toEqual([]);
    expect(await busca('roteador')).toEqual([]);
    const sugestao = (await busca('impressora'))[0]!;
    expect(sugestao.trecho).toBe('Reinicie o serviço de impressão.');
  });

  it('abrir o artigo: o público abre; o interno, o arquivado e o que não existe dão a mesma resposta (404)', async () => {
    const publico = await publicar('Wi-Fi lento', 'Troque o canal.');
    const interno = await criar(tecnico.cookies, { titulo: 'Interno qualquer' });
    const arquivado = await publicar('Outro artigo', 'texto');
    await pedir(gestor, 'POST', `/api/artigos/${arquivado}/arquivar`);
    const cliente = await clienteDoPortal();
    const ok = await get(t.app, `/api/portal/artigos/${publico}`, cliente.cookies);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ titulo: 'Wi-Fi lento', corpo: 'Troque o canal.' });
    const respostas = await Promise.all(
      [interno.id, arquivado, '00000000-0000-4000-8000-000000000000'].map((id) =>
        get(t.app, `/api/portal/artigos/${id}`, cliente.cookies),
      ),
    );
    expect(respostas.map((r) => r.statusCode)).toEqual([404, 404, 404]);
    expect(new Set(respostas.map((r) => r.body)).size).toBe(1);
    // An archived public article leaves the search too.
    expect(
      (await get(t.app, '/api/portal/artigos?q=artigo', cliente.cookies)).json<unknown[]>(),
    ).toEqual([]);
  });

  it('a busca pede pelo menos 3 letras; sem login é 401; a equipe não usa a rota do cliente (403)', async () => {
    const cliente = await clienteDoPortal();
    const curta = await get(t.app, '/api/portal/artigos?q=ab', cliente.cookies);
    expect(curta.statusCode).toBe(400);
    expect(curta.body).toContain('pelo menos 3 letras');
    expect((await get(t.app, '/api/portal/artigos?q=impressora')).statusCode).toBe(401);
    expect((await get(t.app, '/api/portal/artigos?q=impressora', tecnico.cookies)).statusCode).toBe(
      403,
    );
  });

  void maquinas;
});
