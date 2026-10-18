// David, 2026-10-18 (step 11): the access and security e-mails (invitation, invitation for someone
// who already has an account, password recovery, new device) exist since stage 1. They must stay
// exactly the same, expose nothing new, and never depend on the notice preferences.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  emailConvite,
  emailConviteJaTemConta,
  emailNovoDispositivo,
  emailRecuperacao,
} from '../src/email/modelos.js';
import { preferenciasAviso } from '../src/db/schema.js';
import { criarAppTeste, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import { criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';
import { vi } from 'vitest';

const ASSINATURA =
  '\n\nCybertec Soluções em Informática\nEste é um e-mail automático. Não responda.';

describe('the texts are the ones of stage 1 (nothing new, nothing extra)', () => {
  it('invitation', () => {
    expect(emailConvite('a@x.com', 'https://app/convite#token=T', 48)).toEqual({
      para: 'a@x.com',
      assunto: 'Convite para o sistema de chamados da Cybertec',
      texto:
        'Você foi convidado para acessar o sistema de chamados da Cybertec.\n\n' +
        'Para criar sua senha, abra o link abaixo:\nhttps://app/convite#token=T\n\n' +
        'O link vale por 48 horas e só pode ser usado uma vez.' +
        ASSINATURA,
    });
  });

  it('invitation for an address that already has an account (no link, no customer name)', () => {
    expect(emailConviteJaTemConta('a@x.com', 'https://app/entrar')).toEqual({
      para: 'a@x.com',
      assunto: 'Você já tem acesso ao sistema de chamados da Cybertec',
      texto:
        'Alguém pediu um convite para este e-mail, mas ele já tem uma conta no sistema.\n\n' +
        'Para entrar, use o endereço abaixo. Se esqueceu a senha, use "Esqueci a senha" na tela de entrada:\nhttps://app/entrar\n\n' +
        'Se você não esperava isso, pode ignorar este e-mail.' +
        ASSINATURA,
    });
  });

  it('password recovery', () => {
    expect(emailRecuperacao('a@x.com', 'https://app/redefinir#token=T', 30)).toEqual({
      para: 'a@x.com',
      assunto: 'Criar uma nova senha',
      texto:
        'Recebemos um pedido para criar uma nova senha para a sua conta.\n\n' +
        'Para continuar, abra o link abaixo:\nhttps://app/redefinir#token=T\n\n' +
        'O link vale por 30 minutos e só pode ser usado uma vez. ' +
        'Se você não fez esse pedido, ignore este e-mail: sua senha atual continua valendo.' +
        ASSINATURA,
    });
  });

  it('new device', () => {
    const m = emailNovoDispositivo(
      'a@x.com',
      'Chrome no Windows',
      new Date('2026-10-18T15:00:00Z'),
    );
    expect(m).toEqual({
      para: 'a@x.com',
      assunto: 'Novo acesso à sua conta',
      texto:
        'Sua conta foi acessada de um dispositivo novo.\n\n' +
        'Dispositivo: Chrome no Windows\nData: 18/10/2026, 12:00:00 (horário de Brasília)\n\n' +
        'Se foi você, não precisa fazer nada. Se não reconhece este acesso, ' +
        'troque sua senha agora pela opção "Esqueci a senha" e avise a Cybertec.' +
        ASSINATURA,
    });
  });
});

describe('they never depend on the notice preferences', () => {
  let t: AppTeste;
  beforeAll(async () => {
    t = await criarAppTeste();
  });
  afterAll(async () => {
    await t.app.close();
    await encerrarConexoes();
  });
  beforeEach(limparBanco);

  it('password recovery still arrives with every notice switch off', async () => {
    const a = await criarCliente('Hospital A');
    const u = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    await owner.db
      .insert(preferenciasAviso)
      .values({ usuarioId: u.usuario.id, emailStatus: false, emailResposta: false });
    t.mailer.enviadas.length = 0;
    const r = await post(t.app, '/api/auth/recuperar-senha', { email: u.usuario.email });
    expect(r.statusCode).toBeLessThan(300);
    await vi.waitFor(() => expect(t.mailer.para(u.usuario.email)).toHaveLength(1));
    expect(t.mailer.para(u.usuario.email)[0]?.assunto).toBe('Criar uma nova senha');
    // Nothing about the preference table changed.
    expect(
      await owner.db
        .select()
        .from(preferenciasAviso)
        .where(eq(preferenciasAviso.usuarioId, u.usuario.id)),
    ).toHaveLength(1);
  });

  it('the invitation of a customer manager still arrives (the recipient has no preferences yet)', async () => {
    const a = await criarCliente('Hospital A');
    const gestor = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
      gestorCliente: true,
    });
    t.mailer.enviadas.length = 0;
    const r = await post(
      t.app,
      '/api/equipe-cliente/convites',
      { email: 'colega.novo@teste.local', clienteId: a.id, unidadeIds: [a.unidadeId] },
      gestor.cookies,
    );
    expect(r.statusCode).toBe(202);
    await vi.waitFor(() => expect(t.mailer.para('colega.novo@teste.local')).toHaveLength(1));
    expect(t.mailer.para('colega.novo@teste.local')[0]?.assunto).toBe(
      'Convite para o sistema de chamados da Cybertec',
    );
  });

  it('the code of the access e-mails does not even read the preference table or the notice switch', () => {
    const raiz = join(__dirname, '..', 'src');
    const arquivos: string[] = [];
    const varrer = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) varrer(p);
        else if (p.endsWith('.ts')) arquivos.push(p);
      }
    };
    varrer(join(raiz, 'auth'));
    varrer(join(raiz, 'usuarios'));
    arquivos.push(join(raiz, 'email', 'email.ts'), join(raiz, 'email', 'avisar-acesso.ts'));
    expect(arquivos.length).toBeGreaterThan(3);
    for (const a of arquivos) {
      const texto = readFileSync(a, 'utf8');
      expect(texto, a).not.toMatch(/preferenciasAviso|AVISOS_EMAIL_ATIVO|emailAvisoChamado/);
    }
  });
});
