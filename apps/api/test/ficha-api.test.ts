// The customer sheet API (David, 2026-11-07): read and save as one document, passwords encrypted and only shown on request to who may see
// them, optimistic lock, audit without values, and the portfolio of the technician.
import type { FichaCliente } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decifrar } from '../src/seguranca/tokens.js';
import {
  criarAppTeste,
  get,
  ORIGEM,
  post,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { criarCliente, criarSetor, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

const CHAVE = Buffer.alloc(32, 9).toString('base64url');

let t: AppTeste;
let semChave: AppTeste;
beforeAll(async () => {
  const limites = { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_API_POR_MIN: 5000 };
  t = await criarAppTeste({ config: { ...limites, SEGREDOS_CHAVE: CHAVE } });
  semChave = await criarAppTeste({ config: limites });
});
afterAll(async () => {
  await t.app.close();
  await semChave.app.close();
  await encerrarConexoes();
});

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let gestor: Cookies;
let tecnicoA: Cookies;
let tecnicoB: Cookies;
let tecnicoSemEdicao: Cookies;
let portal: Cookies;
let gestorId: string;

const put = (app: AppTeste, id: string, corpo: object, cookies: Cookies) =>
  app.app.inject({
    method: 'PUT',
    url: `/api/clientes/${id}/ficha`,
    payload: corpo,
    cookies,
    headers: { origin: ORIGEM },
  });
const ler = (app: AppTeste, id: string, cookies: Cookies) =>
  get(app.app, `/api/clientes/${id}/ficha`, cookies);
const senhaDe = (
  app: AppTeste,
  clienteId: string,
  alvo: 'ativo' | 'extra',
  itemId: string,
  cookies: Cookies,
) => post(app.app, `/api/clientes/${clienteId}/ficha/senha`, { alvo, itemId }, cookies);

const DOC = {
  geral: {
    inscricaoEstadual: 'ISENTO',
    telefonePrincipal: '(44) 3023-0236',
    horarioFuncionamento: '07h às 18h',
    dataCadastro: '2026-10-13',
    tecnicoResponsavel: 'Cristiano',
  },
  contatos: [
    { funcao: 'Responsável financeiro', nome: 'Fernanda', telefone: '44 98837-9569' },
    { funcao: 'Contato principal', extras: [{ rotulo: 'Melhor horário', valor: 'de manhã' }] },
  ],
  ativos: [
    {
      tipo: 'roteador',
      nome: 'Roteador 1',
      ipAcesso: '192.168.0.1',
      usuario: 'admin',
      senha: 'segredo-1',
    },
    { tipo: 'roteador', nome: 'Roteador 2', senha: 'segredo-2' },
    { tipo: 'roteador', nome: 'Roteador 3' },
    { tipo: 'link_internet', nome: 'VIVO', extras: [{ rotulo: 'IP público', valor: '' }] },
  ],
  extras: [
    { rotulo: 'Senha do Wi-Fi', secreto: true, valor: 'wifi-1234' },
    { rotulo: 'Tel. suporte do provedor', valor: '10315' },
  ],
};

async function salvarCompleta(clienteId = a.id): Promise<FichaCliente> {
  const r = await put(t, clienteId, DOC, gestor);
  expect(r.statusCode, r.body).toBe(200);
  return r.json<FichaCliente>();
}

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  const g = await usuarioLogado(t.app, { perfis: ['gestor'] });
  gestor = g.cookies;
  gestorId = g.usuario.id;
  tecnicoA = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  tecnicoB = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] })).cookies;
  tecnicoSemEdicao = (
    await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [a.id],
      individuais: [{ permissao: 'editar_ficha_cliente', concedida: false }],
    })
  ).cookies;
  portal = (
    await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    })
  ).cookies;
});

describe('ler a ficha', () => {
  it('um cliente sem ficha devolve o cadastro e listas vazias, com as permissões de quem lê', async () => {
    const g = (await ler(t, a.id, gestor)).json<FichaCliente>();
    expect(g.atualizadoEm).toBeNull();
    expect(g.cadastro.razaoSocial).toBe('Hospital A');
    expect(g.contatos).toEqual([]);
    expect(g.ativos).toEqual([]);
    expect(g.extras).toEqual([]);
    expect(g.podeEditar).toBe(true);
    expect(g.podeVerSenhas).toBe(true);
    const tec = (await ler(t, a.id, tecnicoA)).json<FichaCliente>();
    expect(tec.podeEditar).toBe(true);
    expect(tec.podeVerSenhas).toBe(false);
    const semEdicao = (await ler(t, a.id, tecnicoSemEdicao)).json<FichaCliente>();
    expect(semEdicao.podeEditar).toBe(false);
  });

  it('o técnico de outra carteira e o portal do cliente não alcançam a ficha', async () => {
    await salvarCompleta();
    expect((await ler(t, a.id, tecnicoB)).statusCode).toBe(404);
    expect((await ler(t, a.id, portal)).statusCode).toBe(404);
    expect((await ler(t, a.id, {})).statusCode).toBe(401);
  });
});

describe('salvar a ficha', () => {
  it('guarda tudo (três roteadores, contatos, campos extras) e devolve a ficha sem nenhuma senha', async () => {
    const f = await salvarCompleta();
    expect(f.atualizadoEm).not.toBeNull();
    expect(f.geral.inscricaoEstadual).toBe('ISENTO');
    expect(f.contatos.map((c) => c.funcao)).toEqual([
      'Responsável financeiro',
      'Contato principal',
    ]);
    expect(f.contatos[1]?.extras).toMatchObject([{ rotulo: 'Melhor horário', valor: 'de manhã' }]);
    expect(f.ativos.map((x) => x.nome)).toEqual(['Roteador 1', 'Roteador 2', 'Roteador 3', 'VIVO']);
    expect(f.ativos.map((x) => x.temSenha)).toEqual([true, true, false, false]);
    expect(f.extras.map((x) => x.rotulo)).toEqual(['Senha do Wi-Fi', 'Tel. suporte do provedor']);
    expect(f.extras[0]).toMatchObject({ secreto: true, valor: null, temValor: true });
    expect(f.extras[1]).toMatchObject({ secreto: false, valor: '10315' });
    const corpo = (await ler(t, a.id, gestor)).body;
    for (const segredo of ['segredo-1', 'segredo-2', 'wifi-1234', 'senhaCifrada', 'v1.']) {
      expect(corpo).not.toContain(segredo);
    }
    expect((await ler(t, a.id, gestor)).json<FichaCliente>()).toEqual(f);
  });

  it('as senhas ficam cifradas no banco, não em texto aberto', async () => {
    const f = await salvarCompleta();
    const r = await owner.pool.query<{ senha_cifrada: string }>(
      `select senha_cifrada from ficha_ativos where id = $1`,
      [f.ativos[0]?.id],
    );
    const cifrado = r.rows[0]!.senha_cifrada;
    expect(cifrado.startsWith('v1.')).toBe(true);
    expect(cifrado).not.toContain('segredo-1');
    expect(decifrar(cifrado, CHAVE)).toBe('segredo-1');
    const wifi = await owner.pool.query<{ valor: string | null; valor_cifrado: string }>(
      `select valor, valor_cifrado from ficha_campos_extras where id = $1`,
      [f.extras[0]?.id],
    );
    expect(wifi.rows[0]?.valor).toBeNull();
    expect(decifrar(wifi.rows[0]!.valor_cifrado, CHAVE)).toBe('wifi-1234');
  });

  it('o técnico edita a ficha, mas guardar ou apagar senha é recusado (403) e nada muda', async () => {
    const f = await salvarCompleta();
    const doc = (senha: unknown) => ({
      atualizadoEm: f.atualizadoEm,
      geral: { ...DOC.geral, tecnicoResponsavel: 'Outro' },
      contatos: f.contatos.map((c) => ({ id: c.id, funcao: c.funcao })),
      ativos: f.ativos.map((x, i) => ({
        id: x.id,
        tipo: x.tipo,
        nome: x.nome,
        ...(i === 0 && senha !== undefined ? { senha } : {}),
      })),
      extras: [],
    });
    expect((await put(t, a.id, doc('nova'), tecnicoA)).statusCode).toBe(403);
    expect((await put(t, a.id, doc(null), tecnicoA)).statusCode).toBe(403);
    expect((await ler(t, a.id, gestor)).json<FichaCliente>().geral.tecnicoResponsavel).toBe(
      'Cristiano',
    );
    // Without touching the password fields the technician saves, and the passwords stay.
    const ok = await put(t, a.id, doc(undefined), tecnicoA);
    expect(ok.statusCode, ok.body).toBe(200);
    const depois = ok.json<FichaCliente>();
    expect(depois.geral.tecnicoResponsavel).toBe('Outro');
    expect(depois.ativos.map((x) => x.temSenha)).toEqual([true, true, false, false]);
    expect(depois.extras).toEqual([]);
  });

  it('quem não tem a permissão de editar recebe 403', async () => {
    expect(
      (await put(t, a.id, { ...DOC, ativos: [], extras: [] }, tecnicoSemEdicao)).statusCode,
    ).toBe(403);
  });

  it('o técnico de outra carteira não salva (404) e nada é criado', async () => {
    const r = await put(t, a.id, { ...DOC, ativos: [], extras: [] }, tecnicoB);
    expect(r.statusCode).toBe(404);
    const n = await owner.pool.query(`select count(*)::int as n from ficha_contatos`);
    expect(n.rows[0].n).toBe(0);
  });

  it('senha ausente mantém, null apaga, texto troca', async () => {
    const f = await salvarCompleta();
    const base = (senha: unknown) => ({
      atualizadoEm: f.atualizadoEm,
      geral: {},
      contatos: [],
      ativos: [
        { id: f.ativos[0]?.id, tipo: 'roteador', ...(senha === undefined ? {} : { senha }) },
      ],
      extras: [],
    });
    let r = await put(t, a.id, base(undefined), gestor);
    expect(r.json<FichaCliente>().ativos[0]?.temSenha).toBe(true);
    const id = f.ativos[0]!.id;
    let v = await senhaDe(t, a.id, 'ativo', id, gestor);
    expect(v.json<{ senha: string }>().senha).toBe('segredo-1');

    r = await put(
      t,
      a.id,
      { ...base('nova-senha'), atualizadoEm: r.json<FichaCliente>().atualizadoEm },
      gestor,
    );
    expect(r.statusCode, r.body).toBe(200);
    v = await senhaDe(t, a.id, 'ativo', id, gestor);
    expect(v.json<{ senha: string }>().senha).toBe('nova-senha');

    r = await put(
      t,
      a.id,
      { ...base(null), atualizadoEm: r.json<FichaCliente>().atualizadoEm },
      gestor,
    );
    expect(r.json<FichaCliente>().ativos[0]?.temSenha).toBe(false);
    expect((await senhaDe(t, a.id, 'ativo', id, gestor)).statusCode).toBe(404);
  });

  it('o item que sai do documento é apagado, com os campos extras dele', async () => {
    const f = await salvarCompleta();
    const vivo = f.ativos[0]!;
    const r = await put(
      t,
      a.id,
      {
        atualizadoEm: f.atualizadoEm,
        geral: {},
        contatos: [],
        ativos: [{ id: vivo.id, tipo: 'roteador', nome: vivo.nome }],
        extras: [],
      },
      gestor,
    );
    expect(r.statusCode, r.body).toBe(200);
    const depois = r.json<FichaCliente>();
    expect(depois.ativos.map((x) => x.id)).toEqual([vivo.id]);
    expect(depois.contatos).toEqual([]);
    const extras = await owner.pool.query(`select count(*)::int as n from ficha_campos_extras`);
    expect(extras.rows[0].n).toBe(0);
  });

  it('um campo extra que passa de aberto para secreto vira um campo novo e perde o valor aberto', async () => {
    const f = await salvarCompleta();
    const aberto = f.extras[1]!;
    const r = await put(
      t,
      a.id,
      {
        atualizadoEm: f.atualizadoEm,
        geral: {},
        contatos: [],
        ativos: [],
        extras: [{ id: aberto.id, rotulo: aberto.rotulo, secreto: true, valor: 'agora-secreto' }],
      },
      gestor,
    );
    expect(r.statusCode, r.body).toBe(200);
    const novo = r.json<FichaCliente>().extras[0]!;
    expect(novo).toMatchObject({ secreto: true, valor: null, temValor: true });
    expect((await senhaDe(t, a.id, 'extra', novo.id, gestor)).json<{ senha: string }>().senha).toBe(
      'agora-secreto',
    );
    const aberta = await owner.pool.query(
      `select count(*)::int as n from ficha_campos_extras where valor = '10315'`,
    );
    expect(aberta.rows[0].n).toBe(0);
  });

  it('o segundo a salvar a partir da mesma leitura recebe 409, e a ficha do primeiro fica', async () => {
    const f = await salvarCompleta();
    const doc = (nome: string) => ({
      atualizadoEm: f.atualizadoEm,
      geral: { tecnicoResponsavel: nome },
      contatos: [],
      ativos: [],
      extras: [],
    });
    expect((await put(t, a.id, doc('Primeiro'), gestor)).statusCode).toBe(200);
    const segundo = await put(t, a.id, doc('Segundo'), tecnicoA);
    expect(segundo.statusCode).toBe(409);
    expect((await ler(t, a.id, gestor)).json<FichaCliente>().geral.tecnicoResponsavel).toBe(
      'Primeiro',
    );
  });

  it('a primeira gravação não aceita um "atualizadoEm" inventado', async () => {
    const r = await put(
      t,
      a.id,
      { atualizadoEm: '2026-01-01T00:00:00.000Z', geral: {}, contatos: [], ativos: [], extras: [] },
      gestor,
    );
    expect(r.statusCode).toBe(409);
  });

  it('recusa o que o schema recusa (tipo desconhecido, campo desconhecido) e um id de outro cliente', async () => {
    const vazio = { geral: {}, contatos: [], extras: [] };
    expect(
      (await put(t, a.id, { ...vazio, ativos: [{ tipo: 'geladeira' }] }, gestor)).statusCode,
    ).toBe(400);
    expect(
      (await put(t, a.id, { ...vazio, ativos: [], senhaCifrada: 'x' }, gestor)).statusCode,
    ).toBe(400);
    const deB = await salvarCompleta(b.id);
    const r = await put(
      t,
      a.id,
      { ...vazio, ativos: [{ id: deB.ativos[0]?.id, tipo: 'roteador' }] },
      gestor,
    );
    expect(r.statusCode).toBe(400);
    // The sheet of B is untouched.
    expect((await ler(t, b.id, gestor)).json<FichaCliente>().ativos).toHaveLength(4);
  });
});

describe('mostrar a senha', () => {
  it('o gestor vê a senha pedindo, e fica na auditoria sem o valor', async () => {
    const f = await salvarCompleta();
    const r = await senhaDe(t, a.id, 'ativo', f.ativos[0]!.id, gestor);
    expect(r.statusCode).toBe(200);
    expect(r.json<{ senha: string }>().senha).toBe('segredo-1');
    expect(r.headers['cache-control']).toMatch(/no-store/);
    const wifi = await senhaDe(t, a.id, 'extra', f.extras[0]!.id, gestor);
    expect(wifi.json<{ senha: string }>().senha).toBe('wifi-1234');
    const aud = await owner.pool.query<{ acao: string; usuario_id: string; detalhes: unknown }>(
      `select acao, usuario_id, detalhes from auditoria where acao = 'ficha_senha_vista' order by ocorrido_em`,
    );
    expect(aud.rows).toHaveLength(2);
    expect(aud.rows[0]?.usuario_id).toBe(gestorId);
    expect(JSON.stringify(aud.rows)).not.toMatch(/segredo|wifi-1234/);
  });

  it('o técnico não vê (403); com a permissão mas de outra carteira, 404; nem pelo cliente errado', async () => {
    const f = await salvarCompleta();
    const id = f.ativos[0]!.id;
    expect((await senhaDe(t, a.id, 'ativo', id, tecnicoA)).statusCode).toBe(403);
    expect((await senhaDe(t, a.id, 'ativo', id, tecnicoB)).statusCode).toBe(403);
    const tecnicoComSenhaDeB = (
      await usuarioLogado(t.app, {
        perfis: ['tecnico'],
        carteira: [b.id],
        individuais: [{ permissao: 'ver_senhas_da_ficha', concedida: true }],
      })
    ).cookies;
    expect((await senhaDe(t, a.id, 'ativo', id, tecnicoComSenhaDeB)).statusCode).toBe(404);
    expect((await senhaDe(t, a.id, 'ativo', id, portal)).statusCode).toBe(404);
    // The item of A asked through the URL of B: not found.
    expect((await senhaDe(t, b.id, 'ativo', id, gestor)).statusCode).toBe(404);
    // A field that is not secret has no password to show.
    expect((await senhaDe(t, a.id, 'extra', f.extras[1]!.id, gestor)).statusCode).toBe(404);
  });
});

describe('sem a chave de criptografia', () => {
  it('a ficha funciona sem senhas; guardar ou mostrar senha responde 503', async () => {
    const semSenhas = {
      ...DOC,
      ativos: DOC.ativos.map(({ senha: _s, ...resto }) => resto),
      extras: [{ rotulo: 'Obs', valor: 'x' }],
    };
    const r = await put(semChave, a.id, semSenhas, gestor);
    expect(r.statusCode, r.body).toBe(200);
    const f = r.json<FichaCliente>();
    expect(
      (
        await put(
          semChave,
          a.id,
          {
            ...semSenhas,
            atualizadoEm: f.atualizadoEm,
            ativos: [{ id: f.ativos[0]?.id, tipo: 'roteador', senha: 'x' }],
          },
          gestor,
        )
      ).statusCode,
    ).toBe(503);
    expect((await senhaDe(semChave, a.id, 'ativo', f.ativos[0]!.id, gestor)).statusCode).toBe(503);
  });
});

describe('auditoria da ficha', () => {
  it('registra quem salvou e quais partes mudaram, sem nenhum valor', async () => {
    await salvarCompleta();
    const aud = await owner.pool.query<{
      usuario_id: string;
      cliente_id: string;
      detalhes: { alteracoes: { campo: string }[] };
    }>(`select usuario_id, cliente_id, detalhes from auditoria where acao = 'ficha_alterada'`);
    expect(aud.rows).toHaveLength(1);
    expect(aud.rows[0]).toMatchObject({ usuario_id: gestorId, cliente_id: a.id });
    expect(aud.rows[0]?.detalhes.alteracoes.map((x) => x.campo).sort()).toEqual(
      ['ativos', 'campos_extras', 'contatos', 'geral', 'senhas'].sort(),
    );
    expect(JSON.stringify(aud.rows)).not.toMatch(/Fernanda|segredo|wifi|Cristiano|192\.168/);
  });

  it('salvar sem mudar nada não cria registro de alteração', async () => {
    const f = await salvarCompleta();
    const igual = {
      atualizadoEm: f.atualizadoEm,
      geral: f.geral,
      contatos: f.contatos.map((c) => ({
        ...c,
        extras: c.extras.map(({ temValor: _t, ...e }) => e),
      })),
      ativos: f.ativos.map(({ temSenha: _t, ...x }) => ({
        ...x,
        extras: x.extras.map(({ temValor: _v, ...e }) => e),
      })),
      extras: f.extras.map(({ temValor: _t, ...e }) =>
        e.secreto ? { id: e.id, rotulo: e.rotulo, secreto: true } : e,
      ),
    };
    const r = await put(t, a.id, igual, gestor);
    expect(r.statusCode, r.body).toBe(200);
    const n = await owner.pool.query(
      `select count(*)::int as n from auditoria where acao = 'ficha_alterada'`,
    );
    expect(n.rows[0].n).toBe(1);
  });
});

describe('o local do equipamento (mapa de rede)', () => {
  const doc = (ativos: object[], atualizadoEm: string | null = null) => ({
    ...(atualizadoEm ? { atualizadoEm } : {}),
    geral: {},
    contatos: [],
    ativos,
    extras: [],
  });

  it('grava e devolve a unidade e o setor do equipamento; o técnico da carteira também pode', async () => {
    const setor = await criarSetor(a, 'Recepção');
    const r = await put(
      t,
      a.id,
      doc([{ tipo: 'switch', nome: 'Switch do rack', unidadeId: a.unidadeId, setorId: setor.id }]),
      tecnicoA,
    );
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json<FichaCliente>().ativos[0]).toMatchObject({
      unidadeId: a.unidadeId,
      setorId: setor.id,
    });
    const lido = (await ler(t, a.id, gestor)).json<FichaCliente>();
    expect(lido.ativos[0]).toMatchObject({ unidadeId: a.unidadeId, setorId: setor.id });
  });

  it('o equipamento novo, sem local, vem com unidade e setor nulos', async () => {
    const r = await put(t, a.id, doc([{ tipo: 'roteador', nome: 'R' }]), gestor);
    expect(r.json<FichaCliente>().ativos[0]).toMatchObject({ unidadeId: null, setorId: null });
  });

  it('ausente mantém o local, null limpa, e trocar só a unidade zera o setor', async () => {
    const setor = await criarSetor(a, 'Recepção');
    const segunda = await owner.pool.query<{ id: string }>(
      `insert into unidades (cliente_id, nome) values ($1, 'Filial') returning id`,
      [a.id],
    );
    let f = (
      await put(
        t,
        a.id,
        doc([{ tipo: 'switch', unidadeId: a.unidadeId, setorId: setor.id }]),
        gestor,
      )
    ).json<FichaCliente>();
    const id = f.ativos[0]!.id;
    // Absent: nothing changes.
    f = (
      await put(t, a.id, doc([{ id, tipo: 'switch', nome: 'novo nome' }], f.atualizadoEm), gestor)
    ).json<FichaCliente>();
    expect(f.ativos[0]).toMatchObject({
      nome: 'novo nome',
      unidadeId: a.unidadeId,
      setorId: setor.id,
    });
    // Another unit and nothing said about the sector: the sector of the old unit would not fit, so it goes.
    f = (
      await put(
        t,
        a.id,
        doc([{ id, tipo: 'switch', unidadeId: segunda.rows[0]!.id }], f.atualizadoEm),
        gestor,
      )
    ).json<FichaCliente>();
    expect(f.ativos[0]).toMatchObject({ unidadeId: segunda.rows[0]!.id, setorId: null });
    // Null clears the place.
    f = (
      await put(
        t,
        a.id,
        doc([{ id, tipo: 'switch', unidadeId: null, setorId: null }], f.atualizadoEm),
        gestor,
      )
    ).json<FichaCliente>();
    expect(f.ativos[0]).toMatchObject({ unidadeId: null, setorId: null });
  });

  it('unidade ou setor de outro cliente, ou setor de outra unidade, é recusado com 400 e nada é gravado', async () => {
    const setorDoB = await criarSetor(b, 'Sala do B');
    const setorDoA = await criarSetor(a, 'Recepção');
    const segunda = await owner.pool.query<{ id: string }>(
      `insert into unidades (cliente_id, nome) values ($1, 'Filial') returning id`,
      [a.id],
    );
    const tenta = (extra: object) => put(t, a.id, doc([{ tipo: 'switch', ...extra }]), gestor);
    expect((await tenta({ unidadeId: b.unidadeId })).statusCode).toBe(400);
    expect((await tenta({ unidadeId: a.unidadeId, setorId: setorDoB.id })).statusCode).toBe(400);
    expect((await tenta({ unidadeId: segunda.rows[0]!.id, setorId: setorDoA.id })).statusCode).toBe(
      400,
    );
    expect((await tenta({ setorId: setorDoA.id })).statusCode).toBe(400);
    const n = await owner.pool.query(
      `select count(*)::int as n from ficha_ativos where cliente_id = $1`,
      [a.id],
    );
    expect(n.rows[0].n).toBe(0);
  });
});
