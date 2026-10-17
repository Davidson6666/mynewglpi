// LGPD request notice recipients (docs/etapa-4.md, David 2026-10-16/17): the store's
// managers and the admins. The full request flow is tested with its routes (step 13).
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { destinatariosSolicitacaoLgpd } from '../src/chamados/notificacoes.js';
import { usuarios } from '../src/db/schema.js';
import {
  comoApp,
  criarCliente,
  criarUsuario,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

afterAll(encerrarConexoes);
beforeEach(limparBanco);

describe('LGPD request notice', () => {
  it('goes to the store gestor and the admins only', async () => {
    const c = await criarCliente();
    const admin = await criarUsuario({ perfis: ['admin'] });
    const gestor = await criarUsuario({ perfis: ['gestor'] });
    const gestorInativo = await criarUsuario({ perfis: ['gestor'] });
    await owner.db.update(usuarios).set({ ativo: false }).where(eq(usuarios.id, gestorInativo.id));
    await criarUsuario({ perfis: ['tecnico_amplo'] });
    // The customer's own manager is not a recipient.
    const gestorCliente = await criarUsuario({
      perfis: ['cliente'],
      clientes: [c.id],
      gestorCliente: true,
    });
    const comum = await criarUsuario({ perfis: ['cliente'], clientes: [c.id] });

    // The request is created in the customer's own context, so resolve recipients there.
    const ids = await comoApp(comum.id, (tx) => destinatariosSolicitacaoLgpd(tx));
    expect(ids.sort()).toEqual([admin.id, gestor.id].sort());
    expect(ids).not.toContain(gestorCliente.id);
  });
});
