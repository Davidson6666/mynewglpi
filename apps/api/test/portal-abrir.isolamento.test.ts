// MANDATORY isolation tests for step 8 (docs/etapa-4.md): what a customer can point at when
// opening a ticket, and the portal's own search. A resource of another customer or of a unit
// not released answers exactly like one that does not exist.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chamadoComentarios, chamados, unidades, usuarios } from '../src/db/schema.js';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  criarMaquina,
  criarSetor,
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
beforeEach(limparBanco);

const ANYDESK = '555666777';
const INTERNO = 'SENHA-WIFI-ANOTADA-PELO-TECNICO';
const IP = '10.77.88.99';
const SERIAL = 'SERIAL-SECRETO-ZZ9';
const PATRIMONIO = 'PATRIM-SECRETO-4242';
const DESCONHECIDO = '88888888-8888-4888-8888-888888888888';

async function cenario() {
  const a = await criarCliente('Hospital A');
  const [u2] = await owner.db
    .insert(unidades)
    .values({ clienteId: a.id, nome: 'Filial sem acesso' })
    .returning();
  const b = await criarCliente('Advocacia B');
  const setorA = await criarSetor(a, 'Financeiro');
  const setorB = await criarSetor(b, 'Jurídico');
  const maqA = await criarMaquina(a, {
    nome: 'FIN-01',
    setorId: setorA.id,
    anydeskId: ANYDESK,
    ipInterno: IP,
    serial: SERIAL,
    patrimonio: PATRIMONIO,
  });
  const maqFilial = await criarMaquina({ id: a.id, unidadeId: u2!.id }, { nome: 'FILIAL-01' });
  const maqB = await criarMaquina(b, { nome: 'JUR-01', setorId: setorB.id });
  const na1 = [{ clienteId: a.id, unidadeId: a.unidadeId }];
  const comum = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
  });
  const colega = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
  });
  const gestor = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
    gestorCliente: true,
  });
  const donoB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
  });
  return { a, b, u2: u2!.id, maqA, maqFilial, maqB, comum, colega, gestor, donoB };
}

const valido = {
  urgencia: 'media',
  titulo: 'Impressora não imprime',
  descricao: 'A impressora do setor parou de imprimir desde ontem à tarde.',
};
const abrir = (cookies: Record<string, string>, extra: Record<string, unknown>) =>
  post(t.app, '/api/portal/chamados', { ...valido, ...extra }, cookies);
const totalChamados = async () => (await owner.db.select().from(chamados)).length;

describe('what a customer can point at when opening a ticket', () => {
  it('a machine of another customer, of a unit not released, or unknown: the same answer', async () => {
    const c = await cenario();
    const respostas = [];
    for (const maquinaId of [c.maqB.id, c.maqFilial.id, DESCONHECIDO]) {
      const r = await abrir(c.comum.cookies, { maquinaId });
      expect(r.statusCode, maquinaId).toBe(400);
      respostas.push(r.body);
    }
    expect(new Set(respostas).size).toBe(1);
    expect(await totalChamados()).toBe(0);
  });

  it('a unit of another customer, of a unit not released, or unknown: the same answer', async () => {
    const c = await cenario();
    const respostas = [];
    for (const unidadeId of [c.b.unidadeId, c.u2, DESCONHECIDO]) {
      const r = await abrir(c.comum.cookies, { unidadeId });
      expect(r.statusCode, unidadeId).toBe(400);
      respostas.push(r.body);
    }
    expect(new Set(respostas).size).toBe(1);
    expect(await totalChamados()).toBe(0);
  });

  it('a category of another customer is refused', async () => {
    const c = await cenario();
    const { categorias } = await import('../src/db/schema.js');
    const [propria] = await owner.db
      .insert(categorias)
      .values({ clienteId: c.b.id, nome: 'Categoria só do B' })
      .returning();
    const r = await abrir(c.comum.cookies, { categoriaId: propria?.id });
    expect(r.statusCode).toBe(400);
    expect(await totalChamados()).toBe(0);
  });

  it('the new ticket belongs to the user and the unit: nobody else sees it, the manager does', async () => {
    const c = await cenario();
    const r = await abrir(c.comum.cookies, { maquinaId: c.maqA.id });
    expect(r.statusCode).toBe(201);
    const id = r.json().id;
    expect((await get(t.app, `/api/portal/chamados/${id}`, c.comum.cookies)).statusCode).toBe(200);
    expect((await get(t.app, `/api/portal/chamados/${id}`, c.gestor.cookies)).statusCode).toBe(200);
    expect((await get(t.app, `/api/portal/chamados/${id}`, c.colega.cookies)).statusCode).toBe(404);
    expect((await get(t.app, `/api/portal/chamados/${id}`, c.donoB.cookies)).statusCode).toBe(404);
  });

  it('the form lists nothing of another customer or of a unit not released', async () => {
    const c = await cenario();
    const f = (await get(t.app, '/api/portal/formulario-chamado', c.comum.cookies)).json();
    expect(f.unidades.map((x: { id: string }) => x.id)).toEqual([c.a.unidadeId]);
    expect(f.maquinas.map((x: { nome: string }) => x.nome)).toEqual(['FIN-01']);
    const corpo = JSON.stringify(f);
    for (const proibido of [
      ANYDESK,
      IP,
      SERIAL,
      PATRIMONIO,
      'JUR-01',
      'FILIAL-01',
      'Filial sem acesso',
      'Advocacia B',
    ]) {
      expect(corpo, proibido).not.toContain(proibido);
    }
  });
});

describe('portal search', () => {
  async function comTickets() {
    const c = await cenario();
    const doComum = await criarChamado(c.a, {
      solicitanteId: c.comum.usuario.id,
      titulo: 'Impressora da recepção',
      maquinaId: c.maqA.id,
    });
    const doColega = await criarChamado(c.a, {
      solicitanteId: c.colega.usuario.id,
      titulo: 'Impressora do almoxarifado',
    });
    const naFilial = await criarChamado(
      { id: c.a.id, unidadeId: c.u2 },
      { solicitanteId: c.comum.usuario.id, titulo: 'Impressora da filial' },
    );
    const doB = await criarChamado(c.b, {
      solicitanteId: c.donoB.usuario.id,
      titulo: 'Impressora do escritório B',
    });
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.a.id] });
    await owner.db.insert(chamadoComentarios).values({
      chamadoId: doComum.id,
      clienteId: c.a.id,
      autorId: tec.usuario.id,
      texto: INTERNO,
      interno: true,
    });
    return { ...c, doComum, doColega, naFilial, doB };
  }
  const buscar = async (cookies: Record<string, string>, q: string) =>
    get(t.app, `/api/portal/busca?q=${encodeURIComponent(q)}`, cookies);
  const idsChamados = (r: { json: () => { chamados: { id: string }[] } }) =>
    r
      .json()
      .chamados.map((x) => x.id)
      .sort();

  it('a common user finds only own tickets; the manager the tickets of the released units', async () => {
    const c = await comTickets();
    expect(idsChamados(await buscar(c.comum.cookies, 'Impressora'))).toEqual([c.doComum.id]);
    expect(idsChamados(await buscar(c.gestor.cookies, 'Impressora'))).toEqual(
      [c.doComum.id, c.doColega.id].sort(),
    );
    expect(idsChamados(await buscar(c.donoB.cookies, 'Impressora'))).toEqual([c.doB.id]);
  });

  it('a ticket of another customer or of a unit not released answers like no match at all', async () => {
    const c = await comTickets();
    const semResultado = await buscar(c.comum.cookies, 'zzzxxxqqq');
    expect(semResultado.json()).toEqual({ chamados: [], maquinas: [] });
    // By title and by number (the other customer's number, with its code).
    const porTitulo = await buscar(c.comum.cookies, 'escritório B');
    expect(porTitulo.json()).toEqual(semResultado.json());
    const porNumero = await buscar(c.comum.cookies, `${c.b.codigoCliente}-${c.doB.numero}`);
    expect(porNumero.json()).toEqual(semResultado.json());
    expect((await buscar(c.comum.cookies, 'da filial')).json()).toEqual(semResultado.json());
    expect((await buscar(c.gestor.cookies, 'da filial')).json()).toEqual(semResultado.json());
  });

  it('finds machines by name or sector, only in released units, with no technical data', async () => {
    const c = await comTickets();
    const porNome = await buscar(c.comum.cookies, 'FIN-0');
    expect(porNome.json().maquinas).toEqual([
      {
        id: c.maqA.id,
        nome: 'FIN-01',
        unidade: expect.stringContaining('Matriz'),
        setor: 'Financeiro',
      },
    ]);
    expect((await buscar(c.comum.cookies, 'Financeiro')).json().maquinas).toHaveLength(1);
    for (const q of ['FILIAL', 'JUR-0', 'Jurídico']) {
      expect((await buscar(c.comum.cookies, q)).json().maquinas, q).toEqual([]);
    }
    expect(porNome.body).not.toMatch(/anydesk|ipInterno|serial|patrimonio/i);
  });

  it('never searches internal comments, AnyDesk IDs, IPs, serials, patrimony or sessions', async () => {
    const c = await comTickets();
    for (const q of [
      INTERNO,
      'SENHA-WIFI',
      ANYDESK,
      '555 666',
      ANYDESK.slice(0, 5),
      IP,
      '10.77',
      SERIAL,
      'SERIAL-SECRETO',
      PATRIMONIO,
      'PATRIM-SECRETO',
    ]) {
      for (const quem of [c.comum, c.gestor]) {
        const r = await buscar(quem.cookies, q);
        expect(r.statusCode, q).toBe(200);
        expect(r.json(), q).toEqual({ chamados: [], maquinas: [] });
      }
    }
  });

  it('LIKE wildcards are plain text, so a customer cannot list everything with % or _', async () => {
    const c = await comTickets();
    for (const q of ['%%', '__', '%a%', 'Im%ra', '\\\\', 'a\\']) {
      expect((await buscar(c.comum.cookies, q)).json(), q).toEqual({ chamados: [], maquinas: [] });
    }
  });

  it('finds by ticket number with the customer code', async () => {
    const c = await comTickets();
    await owner.db
      .update(chamados)
      .set({ titulo: 'Sem relação' })
      .where(eq(chamados.id, c.doComum.id));
    const completo = `${c.a.codigoCliente}-${c.doComum.numero}`;
    expect(idsChamados(await buscar(c.comum.cookies, completo))).toEqual([c.doComum.id]);
  });

  it('answers 404-like only through the rules: team users 403, anonymous 401, short text 400', async () => {
    const c = await comTickets();
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.a.id] });
    expect((await buscar(tec.cookies, 'Impressora')).statusCode).toBe(403);
    expect((await get(t.app, '/api/portal/busca?q=Impressora')).statusCode).toBe(401);
    expect((await buscar(c.comum.cookies, 'a')).statusCode).toBe(400);
    expect((await buscar(c.comum.cookies, 'x'.repeat(81))).statusCode).toBe(400);
  });

  it('a deactivated customer cannot search', async () => {
    const c = await comTickets();
    await owner.db
      .update(usuarios)
      .set({ ativo: false })
      .where(eq(usuarios.id, c.comum.usuario.id));
    expect((await buscar(c.comum.cookies, 'Impressora')).statusCode).toBe(401);
  });
});
