// David, 2026-10-18: when access is removed from a person, they are told. The e-mail says only that
// the account was deactivated by whoever administers access (not who) and holds no ticket data. It
// is an access and security e-mail: no preference can turn it off.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chamadoComentarios, preferenciasAviso, usuarios } from '../src/db/schema.js';
import { emailContaDesativada } from '../src/email/modelos.js';
import { criarAppTeste, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import { criarChamado, criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

const ASSINATURA =
  '\n\nCybertec Soluções em Informática\nEste é um e-mail automático. Não responda.';

async function cenario() {
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Advocacia B');
  const na1 = [{ clienteId: a.id, unidadeId: a.unidadeId }];
  const gestor = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
    gestorCliente: true,
  });
  const colega = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
  });
  const donoB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
  });
  const admin = await usuarioLogado(t.app, { perfis: ['admin'] });
  await owner.db
    .update(usuarios)
    .set({ nome: 'Administradora Maria Souza' })
    .where(eq(usuarios.id, admin.usuario.id));
  // A ticket full of fictitious data from the person who will lose access.
  const ch = await criarChamado(a, {
    solicitanteId: colega.usuario.id,
    titulo: 'TITULO-SECRETO-DA-DESATIVACAO',
    descricao: 'DESCRICAO-SECRETA-CPF-123.456.789-09',
  });
  await owner.db.insert(chamadoComentarios).values({
    chamadoId: ch.id,
    clienteId: a.id,
    autorId: colega.usuario.id,
    texto: 'COMENTARIO-SECRETO-DA-DESATIVACAO',
    interno: false,
  });
  t.mailer.enviadas.length = 0;
  return { a, b, gestor, colega, donoB, admin, ch };
}

describe('the text', () => {
  it('is exactly this: deactivated by whoever administers access, with no name and no ticket', () => {
    expect(emailContaDesativada('a@x.com')).toEqual({
      para: 'a@x.com',
      assunto: 'Sua conta foi desativada',
      texto:
        'O seu acesso ao sistema de chamados da Cybertec foi desativado por quem administra o acesso.\n\n' +
        'A partir de agora você não consegue mais entrar. Se você não esperava isso, fale com a Cybertec.' +
        ASSINATURA,
    });
  });
});

describe('the store admin deactivates a person', () => {
  it('tells that person once, with no data of the ticket and without saying who did it', async () => {
    const x = await cenario();
    const r = await post(
      t.app,
      `/api/usuarios/${x.colega.usuario.id}/desativar`,
      {},
      x.admin.cookies,
    );
    expect(r.statusCode).toBe(204);
    expect(t.mailer.enviadas).toHaveLength(1);
    const m = t.mailer.enviadas[0]!;
    expect(m.para).toBe(x.colega.usuario.email);
    expect(m.assunto).toBe('Sua conta foi desativada');
    const tudo = `${m.assunto}\n${m.texto}`;
    for (const proibido of [
      'TITULO-SECRETO',
      'DESCRICAO-SECRETA',
      '123.456.789-09',
      'COMENTARIO-SECRETO',
      'Hospital A',
      'Administradora',
      'Maria Souza',
      x.admin.usuario.email,
      x.gestor.usuario.email,
    ]) {
      expect(tudo, proibido).not.toContain(proibido);
    }
    expect(
      (await owner.db.select().from(usuarios).where(eq(usuarios.id, x.colega.usuario.id)))[0]
        ?.ativo,
    ).toBe(false);
  });

  it('does not repeat when the account is already inactive, and reactivating sends nothing', async () => {
    const x = await cenario();
    await post(t.app, `/api/usuarios/${x.colega.usuario.id}/desativar`, {}, x.admin.cookies);
    await post(t.app, `/api/usuarios/${x.colega.usuario.id}/desativar`, {}, x.admin.cookies);
    expect(t.mailer.enviadas).toHaveLength(1);
    await post(t.app, `/api/usuarios/${x.colega.usuario.id}/reativar`, {}, x.admin.cookies);
    expect(t.mailer.enviadas).toHaveLength(1);
  });

  it('refusing to deactivate oneself sends nothing', async () => {
    const x = await cenario();
    const r = await post(
      t.app,
      `/api/usuarios/${x.admin.usuario.id}/desativar`,
      {},
      x.admin.cookies,
    );
    expect(r.statusCode).toBe(400);
    expect(t.mailer.enviadas).toEqual([]);
  });
});

describe('the customer manager deactivates a colleague', () => {
  it('tells the colleague', async () => {
    const x = await cenario();
    const r = await post(
      t.app,
      `/api/equipe-cliente/usuarios/${x.colega.usuario.id}/desativar`,
      {},
      x.gestor.cookies,
    );
    expect(r.statusCode).toBe(204);
    expect(t.mailer.para(x.colega.usuario.email)).toHaveLength(1);
    expect(t.mailer.enviadas).toHaveLength(1);
    expect(t.mailer.enviadas[0]?.texto).not.toContain('TITULO-SECRETO');
  });

  it('a refused deactivation (other customer, the manager, unknown) sends nothing and answers the same', async () => {
    const x = await cenario();
    const outro = await post(
      t.app,
      `/api/equipe-cliente/usuarios/${x.donoB.usuario.id}/desativar`,
      {},
      x.gestor.cookies,
    );
    const inexistente = await post(
      t.app,
      '/api/equipe-cliente/usuarios/55555555-5555-4555-8555-555555555555/desativar',
      {},
      x.gestor.cookies,
    );
    expect(outro.statusCode).toBe(404);
    expect(outro.body).toBe(inexistente.body);
    expect(t.mailer.enviadas).toEqual([]);
  });
});

describe('it cannot be turned off, and a mail failure does not undo the deactivation', () => {
  it('arrives even with every notice switch off', async () => {
    const x = await cenario();
    await owner.db.insert(preferenciasAviso).values({
      usuarioId: x.colega.usuario.id,
      emailStatus: false,
      emailResposta: false,
      avisosEquipe: false,
    });
    await post(t.app, `/api/usuarios/${x.colega.usuario.id}/desativar`, {}, x.admin.cookies);
    expect(t.mailer.para(x.colega.usuario.email)).toHaveLength(1);
  });

  it('the preference routes have no field for it (refused)', async () => {
    const x = await cenario();
    const r = await t.app.inject({
      method: 'PUT',
      url: '/api/portal/preferencias-aviso',
      payload: {
        emailStatus: true,
        emailResposta: true,
        avisosEquipe: false,
        contaDesativada: false,
      },
      cookies: x.colega.cookies,
      headers: { origin: 'http://localhost:5173' },
    });
    expect(r.statusCode).toBe(400);
  });

  it('if the mail server fails the person is still deactivated and the sessions are revoked', async () => {
    const x = await cenario();
    const espiao = vi.spyOn(t.mailer, 'enviar').mockRejectedValueOnce(new Error('SMTP caiu'));
    const r = await post(
      t.app,
      `/api/usuarios/${x.colega.usuario.id}/desativar`,
      {},
      x.admin.cookies,
    );
    expect(r.statusCode).toBe(204);
    expect(espiao).toHaveBeenCalledTimes(1);
    expect(
      (await owner.db.select().from(usuarios).where(eq(usuarios.id, x.colega.usuario.id)))[0]
        ?.ativo,
    ).toBe(false);
    const sessao = await t.app.inject({
      method: 'GET',
      url: '/api/auth/sessao',
      cookies: x.colega.cookies,
    });
    expect(sessao.statusCode).toBe(401);
    // The failure is logged by type only, never with the address.
    expect(t.logs.join('')).not.toContain(x.colega.usuario.email);
    espiao.mockRestore();
  });
});
