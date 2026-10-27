// Portal, step 10 (docs/etapa-4.md): "Minhas máquinas", "Minha unidade e contatos" and the
// WhatsApp consent. Isolation (unit not released, another customer) is in
// portal-empresa.isolamento.test.ts.
import type { EmpresasPortal } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, clientes, notificacoes, usuarios } from '../src/db/schema.js';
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

const SEGREDOS = {
  anydesk: '555666777',
  ip: '10.20.30.40',
  serial: 'SERIAL-SECRETO-QQ1',
  patrimonio: 'PATRIM-SECRETO-909',
  usuarioAtual: 'Ana Souza da Silva',
};

async function cenario() {
  const a = await criarCliente('Hospital A');
  await owner.db
    .update(clientes)
    .set({
      nomeFantasia: 'Hospital Alfa',
      endereco: 'Rua das Flores, 100',
      cnpj: '11222333000181',
      observacoesInternas: 'CLIENTE-DIFICIL-NAO-MOSTRAR',
    })
    .where(eq(clientes.id, a.id));
  const financeiro = await criarSetor(a, 'Financeiro');
  await criarSetor(a, 'Recepção');
  const m1 = await criarMaquina(a, {
    nome: 'FIN-01',
    setorId: financeiro.id,
    anydeskId: SEGREDOS.anydesk,
    ipInterno: SEGREDOS.ip,
    serial: SEGREDOS.serial,
    patrimonio: SEGREDOS.patrimonio,
    usuarioAtual: SEGREDOS.usuarioAtual,
  });
  const m2 = await criarMaquina(a, { nome: 'RECEPCAO-01' });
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
  for (const [u, nome] of [
    [comum, 'Marina Costa'],
    [colega, 'Paulo Lima'],
    [gestor, 'Helena Dias'],
  ] as const) {
    await owner.db.update(usuarios).set({ nome }).where(eq(usuarios.id, u.usuario.id));
  }
  return { a, m1, m2, comum, colega, gestor };
}

describe('my machines', () => {
  it('lists name, sector, unit, a plain status and the date of the latest ticket the user may see', async () => {
    const x = await cenario();
    const antigo = await criarChamado(x.a, {
      solicitanteId: x.comum.usuario.id,
      maquinaId: x.m1.id,
    });
    const doColega = await criarChamado(x.a, {
      solicitanteId: x.colega.usuario.id,
      maquinaId: x.m1.id,
    });
    const comum = (await get(t.app, '/api/portal/maquinas', x.comum.cookies)).json();
    expect(comum).toEqual([
      {
        id: x.m1.id,
        nome: 'FIN-01',
        setor: 'Financeiro',
        unidade: expect.stringContaining('Matriz'),
        status: 'Não informado',
        ultimoChamadoEm: antigo.abertoEm.toISOString(), // the colleague's later ticket is not counted
        minha: false,
      },
      {
        id: x.m2.id,
        nome: 'RECEPCAO-01',
        setor: null,
        unidade: expect.stringContaining('Matriz'),
        status: 'Não informado',
        ultimoChamadoEm: null,
        minha: false,
      },
    ]);
    // The manager sees every ticket of the released units.
    const gestor = (await get(t.app, '/api/portal/maquinas', x.gestor.cookies)).json();
    expect(gestor.find((m: { id: string }) => m.id === x.m1.id).ultimoChamadoEm).toBe(
      doColega.abertoEm.toISOString(),
    );
  });

  it('the machine page shows only the tickets of that machine the user may see', async () => {
    const x = await cenario();
    const meu = await criarChamado(x.a, {
      solicitanteId: x.comum.usuario.id,
      maquinaId: x.m1.id,
      titulo: 'Meu chamado',
    });
    await criarChamado(x.a, {
      solicitanteId: x.colega.usuario.id,
      maquinaId: x.m1.id,
      titulo: 'Do colega',
    });
    await criarChamado(x.a, {
      solicitanteId: x.comum.usuario.id,
      maquinaId: x.m2.id,
      titulo: 'Outra máquina',
    });
    const comum = (await get(t.app, `/api/portal/maquinas/${x.m1.id}`, x.comum.cookies)).json();
    expect(comum.chamados.map((c: { id: string }) => c.id)).toEqual([meu.id]);
    expect(comum).toMatchObject({ nome: 'FIN-01', setor: 'Financeiro', status: 'Não informado' });
    const gestor = (await get(t.app, `/api/portal/maquinas/${x.m1.id}`, x.gestor.cookies)).json();
    expect(gestor.chamados.map((c: { titulo: string }) => c.titulo).sort()).toEqual([
      'Do colega',
      'Meu chamado',
    ]);
  });

  it('never returns IP, serial, patrimony, current user, AnyDesk ID or any key beyond the allowed ones', async () => {
    const x = await cenario();
    await criarChamado(x.a, { solicitanteId: x.comum.usuario.id, maquinaId: x.m1.id });
    const lista = await get(t.app, '/api/portal/maquinas', x.comum.cookies);
    const ficha = await get(t.app, `/api/portal/maquinas/${x.m1.id}`, x.comum.cookies);
    for (const r of [lista, ficha]) {
      for (const segredo of Object.values(SEGREDOS)) expect(r.body).not.toContain(segredo);
      expect(r.body).not.toMatch(
        /anydesk|ipInterno|serial|patrimonio|usuarioAtual|sessoes|historico/i,
      );
    }
    const chaves = new Set<string>();
    const percorrer = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(percorrer);
      else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) {
          chaves.add(k);
          percorrer(x);
        }
    };
    percorrer(lista.json());
    percorrer(ficha.json());
    const permitidas = new Set([
      'id',
      'nome',
      'setor',
      'unidade',
      'status',
      'ultimoChamadoEm',
      // "Is it mine" (step 9): true or false, never who uses the others.
      'minha',
      'chamados',
      'numero',
      'titulo',
      'urgencia',
      'statusTexto',
      'precisaDeAcao',
      'encerrado',
      'tecnico',
      'maquina',
      'abertoEm',
    ]);
    expect([...chaves].filter((k) => !permitidas.has(k))).toEqual([]);
  });

  it('an inactive machine is not shown, and the list of a user with no machine is empty', async () => {
    const x = await cenario();
    await owner.db
      .update((await import('../src/db/schema.js')).maquinas)
      .set({ ativo: false })
      .where(eq((await import('../src/db/schema.js')).maquinas.id, x.m2.id));
    const lista = (await get(t.app, '/api/portal/maquinas', x.comum.cookies)).json();
    expect(lista.map((m: { id: string }) => m.id)).toEqual([x.m1.id]);
    expect((await get(t.app, `/api/portal/maquinas/${x.m2.id}`, x.comum.cookies)).statusCode).toBe(
      404,
    );
  });
});

describe('my company, units and contacts', () => {
  async function empresa(quem: { cookies: Record<string, string> }) {
    const r = await get(t.app, '/api/portal/empresa', quem.cookies);
    expect(r.statusCode).toBe(200);
    return { corpo: r.body, ...(r.json() as EmpresasPortal) };
  }

  it('shows the company, the released units with their sectors, and the people of those units', async () => {
    const x = await cenario();
    const { empresas } = await empresa(x.comum);
    expect(empresas).toHaveLength(1);
    const e = empresas[0]!;
    expect(e).toMatchObject({
      nome: 'Hospital A',
      nomeFantasia: 'Hospital Alfa',
      endereco: 'Rua das Flores, 100',
      podeGerirEquipe: false,
    });
    expect(e.unidades).toHaveLength(1);
    expect(e.unidades[0]!.setores.sort()).toEqual(['Financeiro', 'Recepção']);
    expect(e.pessoas.map((p) => p.nome)).toEqual(['Helena Dias', 'Marina Costa', 'Paulo Lima']);
    expect(e.pessoas.find((p) => p.nome === 'Helena Dias')?.perfil).toBe('Gestor do cliente');
    expect(e.pessoas.find((p) => p.nome === 'Paulo Lima')?.perfil).toBe('Usuário');
    expect(e.pessoas.filter((p) => p.voce).map((p) => p.nome)).toEqual(['Marina Costa']);
  });

  it('the e-mail of the people is for the customer manager only', async () => {
    const x = await cenario();
    const doComum = await empresa(x.comum);
    for (const p of doComum.empresas[0]!.pessoas) expect(p.email).toBeNull();
    expect(doComum.corpo).not.toContain(x.colega.usuario.email);
    expect(doComum.corpo).not.toContain(x.gestor.usuario.email);
    const doGestor = await empresa(x.gestor);
    expect(doGestor.empresas[0]!.podeGerirEquipe).toBe(true);
    const emails = doGestor.empresas[0]!.pessoas.map((p) => p.email).sort();
    expect(emails).toEqual(
      [x.colega.usuario.email, x.comum.usuario.email, x.gestor.usuario.email].sort(),
    );
  });

  it('never shows the CNPJ, internal notes, deactivated people, people of other units or the store team', async () => {
    const x = await cenario();
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [x.a.id] });
    await owner.db
      .update(usuarios)
      .set({ nome: 'Carlos Técnico' })
      .where(eq(usuarios.id, tec.usuario.id));
    const desativado = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [x.a.id],
      unidades: [{ clienteId: x.a.id, unidadeId: x.a.unidadeId }],
    });
    await owner.db
      .update(usuarios)
      .set({ nome: 'Ex Funcionário', ativo: false })
      .where(eq(usuarios.id, desativado.usuario.id));
    const semUnidade = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [x.a.id] });
    await owner.db
      .update(usuarios)
      .set({ nome: 'Sem Unidade' })
      .where(eq(usuarios.id, semUnidade.usuario.id));
    const { corpo, empresas } = await empresa(x.gestor);
    for (const proibido of [
      '11222333000181',
      'CLIENTE-DIFICIL',
      'Carlos Técnico',
      'Ex Funcionário',
      'Sem Unidade',
      'cnpj',
      'observacoes',
    ]) {
      expect(corpo, proibido).not.toContain(proibido);
    }
    expect(empresas[0]!.pessoas).toHaveLength(3);
  });

  it('a user linked to two units sees both; the people list follows the units the user can see', async () => {
    const x = await cenario();
    const { unidades } = await import('../src/db/schema.js');
    const [u2] = await owner.db
      .insert(unidades)
      .values({ clienteId: x.a.id, nome: 'Filial' })
      .returning();
    const dois = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [x.a.id],
      unidades: [
        { clienteId: x.a.id, unidadeId: x.a.unidadeId },
        { clienteId: x.a.id, unidadeId: u2!.id },
      ],
    });
    const soFilial = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [x.a.id],
      unidades: [{ clienteId: x.a.id, unidadeId: u2!.id }],
    });
    await owner.db
      .update(usuarios)
      .set({ nome: 'Quem Só Da Filial' })
      .where(eq(usuarios.id, soFilial.usuario.id));
    const vistoPeloDois = await empresa(dois);
    expect(
      vistoPeloDois.empresas[0]!.unidades.map((u: { nome: string }) => u.nome).sort(),
    ).toHaveLength(2);
    expect(vistoPeloDois.corpo).toContain('Quem Só Da Filial');
    // The common user of the main unit does not see the unit it was not released, nor its people.
    const vistoPelaComum = await empresa(x.comum);
    expect(vistoPelaComum.empresas[0]!.unidades).toHaveLength(1);
    expect(vistoPelaComum.corpo).not.toContain('Quem Só Da Filial');
    expect(vistoPelaComum.corpo).not.toContain('Filial');
  });
});

describe('WhatsApp consent (criterion 23): stored, withdrawable, never used to send', () => {
  const estado = async (quem: { cookies: Record<string, string> }) =>
    (await get(t.app, '/api/portal/whatsapp', quem.cookies)).json();
  const linha = async (id: string) =>
    (await owner.db.select().from(usuarios).where(eq(usuarios.id, id)))[0]!;
  const auditorias = async (acao: string) =>
    (await owner.db.select().from(auditoria)).filter((a) => a.acao === acao);

  it('starts with no consent', async () => {
    const x = await cenario();
    expect(await estado(x.comum)).toEqual({ aceitoEm: null, retiradoEm: null, ativo: false });
  });

  it('accepting stores the date and writes the audit record', async () => {
    const x = await cenario();
    const r = await post(t.app, '/api/portal/whatsapp/aceitar', {}, x.comum.cookies);
    expect(r.statusCode).toBe(200);
    const { aceitoEm, retiradoEm, ativo } = r.json();
    expect(ativo).toBe(true);
    expect(retiradoEm).toBeNull();
    expect(Math.abs(Date.parse(aceitoEm) - Date.now())).toBeLessThan(60_000);
    expect((await linha(x.comum.usuario.id)).consentimentoWhatsappEm?.toISOString()).toBe(aceitoEm);
    expect((await auditorias('consentimento_whatsapp_dado'))[0]).toMatchObject({
      usuarioId: x.comum.usuario.id,
      entidadeId: x.comum.usuario.id,
    });
  });

  it('accepting again keeps the original date and writes no second record', async () => {
    const x = await cenario();
    const primeiro = (
      await post(t.app, '/api/portal/whatsapp/aceitar', {}, x.comum.cookies)
    ).json();
    const segundo = (await post(t.app, '/api/portal/whatsapp/aceitar', {}, x.comum.cookies)).json();
    expect(segundo.aceitoEm).toBe(primeiro.aceitoEm);
    expect(await auditorias('consentimento_whatsapp_dado')).toHaveLength(1);
  });

  it('withdrawing fills the withdrawal date WITHOUT erasing the date of the consent; both are in the audit', async () => {
    const x = await cenario();
    const aceite = (await post(t.app, '/api/portal/whatsapp/aceitar', {}, x.comum.cookies)).json();
    const retirada = await post(t.app, '/api/portal/whatsapp/retirar', {}, x.comum.cookies);
    expect(retirada.statusCode).toBe(200);
    const depois = retirada.json();
    expect(depois.ativo).toBe(false);
    expect(depois.aceitoEm).toBe(aceite.aceitoEm); // the proof of the consent stays
    expect(Date.parse(depois.retiradoEm)).toBeGreaterThanOrEqual(Date.parse(aceite.aceitoEm));
    const db = await linha(x.comum.usuario.id);
    expect(db.consentimentoWhatsappEm?.toISOString()).toBe(aceite.aceitoEm);
    expect(db.consentimentoWhatsappRetiradoEm?.toISOString()).toBe(depois.retiradoEm);
    expect(await auditorias('consentimento_whatsapp_dado')).toHaveLength(1);
    expect((await auditorias('consentimento_whatsapp_retirado'))[0]).toMatchObject({
      usuarioId: x.comum.usuario.id,
    });
  });

  it('withdrawing without an active consent is refused', async () => {
    const x = await cenario();
    const sem = await post(t.app, '/api/portal/whatsapp/retirar', {}, x.comum.cookies);
    expect(sem.statusCode).toBe(409);
    await post(t.app, '/api/portal/whatsapp/aceitar', {}, x.comum.cookies);
    await post(t.app, '/api/portal/whatsapp/retirar', {}, x.comum.cookies);
    expect(
      (await post(t.app, '/api/portal/whatsapp/retirar', {}, x.comum.cookies)).statusCode,
    ).toBe(409);
    expect(await auditorias('consentimento_whatsapp_retirado')).toHaveLength(1);
  });

  it('accepting again after a withdrawal starts a new consent; the audit keeps the whole history', async () => {
    const x = await cenario();
    await post(t.app, '/api/portal/whatsapp/aceitar', {}, x.comum.cookies);
    await post(t.app, '/api/portal/whatsapp/retirar', {}, x.comum.cookies);
    const novo = (await post(t.app, '/api/portal/whatsapp/aceitar', {}, x.comum.cookies)).json();
    expect(novo).toMatchObject({ ativo: true, retiradoEm: null });
    expect((await auditorias('consentimento_whatsapp_dado')).length).toBe(2);
    expect((await auditorias('consentimento_whatsapp_retirado')).length).toBe(1);
  });

  it('only touches the own row, and the database refuses an inconsistent state', async () => {
    const x = await cenario();
    await post(t.app, '/api/portal/whatsapp/aceitar', {}, x.comum.cookies);
    expect(await estado(x.colega)).toEqual({ aceitoEm: null, retiradoEm: null, ativo: false });
    expect((await linha(x.colega.usuario.id)).consentimentoWhatsappEm).toBeNull();
    // A withdrawal without a consent date cannot exist (check constraint).
    const { erroDoBanco } = await import('./helpers/db.js');
    const msg = await erroDoBanco(
      owner.db
        .update(usuarios)
        .set({ consentimentoWhatsappEm: null, consentimentoWhatsappRetiradoEm: new Date() })
        .where(eq(usuarios.id, x.colega.usuario.id)),
    );
    expect(msg).toContain('usuarios_consentimento_whatsapp');
  });

  it('NO message is sent: no WhatsApp notification, no e-mail, nothing queued', async () => {
    const x = await cenario();
    t.mailer.enviadas.length = 0;
    await post(t.app, '/api/portal/whatsapp/aceitar', {}, x.comum.cookies);
    await post(t.app, '/api/portal/whatsapp/retirar', {}, x.comum.cookies);
    await post(t.app, '/api/portal/whatsapp/aceitar', {}, x.comum.cookies);
    expect(await owner.db.select().from(notificacoes)).toEqual([]);
    expect(t.mailer.enviadas).toEqual([]);
    // The application has no WhatsApp sender at all.
    expect(Object.keys(t.app.deps)).not.toContain('whatsapp');
  });

  it('team users and anonymous requests cannot use the consent routes', async () => {
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'] });
    for (const [metodo, url] of [
      ['GET', '/api/portal/whatsapp'],
      ['POST', '/api/portal/whatsapp/aceitar'],
      ['POST', '/api/portal/whatsapp/retirar'],
    ] as const) {
      const comEquipe = await t.app.inject({
        method: metodo,
        url,
        payload: metodo === 'POST' ? {} : undefined,
        cookies: tec.cookies,
        headers: { origin: 'http://localhost:5173' },
      });
      expect(comEquipe.statusCode, `team ${url}`).toBe(403);
      const anonimo = await t.app.inject({
        method: metodo,
        url,
        payload: metodo === 'POST' ? {} : undefined,
        headers: { origin: 'http://localhost:5173' },
      });
      expect(anonimo.statusCode, `anonymous ${url}`).toBe(401);
    }
    expect((await linha(tec.usuario.id)).consentimentoWhatsappEm).toBeNull();
  });
});
