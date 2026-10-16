// Database-level rules of stage 2 (they hold even if the API is bypassed).
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, eventosMaquina, maquinas, setores, unidades } from '../src/db/schema.js';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  criarSetor,
  criarUsuario,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
} from './helpers/db.js';

afterAll(encerrarConexoes);
beforeEach(limparBanco);

describe('composite keys (criterion 2)', () => {
  it('rejects a machine with a unit of another customer', async () => {
    const a = await criarCliente();
    const b = await criarCliente();
    const gestor = await criarUsuario({ perfis: ['gestor'] });
    const erro = await erroDoBanco(
      comoApp(gestor.id, (tx) =>
        tx.insert(maquinas).values({ clienteId: a.id, unidadeId: b.unidadeId, nome: 'PC' }),
      ),
    );
    expect(erro).toMatch(/maquinas_unidade_fk/);
  });

  it('rejects a machine with a sector of another customer or another unit', async () => {
    const a = await criarCliente();
    const b = await criarCliente();
    const setorB = await criarSetor(b);
    const [filialA] = await owner.db
      .insert(unidades)
      .values({ clienteId: a.id, nome: 'Filial' })
      .returning();
    const setorFilialA = await criarSetor({ id: a.id, unidadeId: filialA!.id });
    for (const setorId of [setorB.id, setorFilialA.id]) {
      const erro = await erroDoBanco(
        owner.db
          .insert(maquinas)
          .values({ clienteId: a.id, unidadeId: a.unidadeId, setorId, nome: 'PC' }),
      );
      expect(erro).toMatch(/maquinas_setor_fk/);
    }
  });

  it('rejects a sector in a unit of another customer', async () => {
    const a = await criarCliente();
    const b = await criarCliente();
    const erro = await erroDoBanco(
      owner.db.insert(setores).values({ clienteId: a.id, unidadeId: b.unidadeId, nome: 'X' }),
    );
    expect(erro).toMatch(/setores_unidade_fk/);
  });
});

describe('uniqueness per customer (criterion 3)', () => {
  it('rejects repeated patrimonio or serial inside a customer, accepts it in another', async () => {
    const a = await criarCliente();
    const b = await criarCliente();
    await criarMaquina(a, { patrimonio: 'PAT-1', serial: 'SN-1' });
    expect(await erroDoBanco(criarMaquina(a, { patrimonio: 'PAT-1' }))).toMatch(
      /maquinas_patrimonio_cliente_unico/,
    );
    expect(await erroDoBanco(criarMaquina(a, { serial: 'SN-1' }))).toMatch(
      /maquinas_serial_cliente_unico/,
    );
    await expect(criarMaquina(b, { patrimonio: 'PAT-1', serial: 'SN-1' })).resolves.toBeDefined();
  });
});

describe('deactivation with active machines (criterion 5, database level)', () => {
  it('a unit or sector with active machines cannot be deactivated', async () => {
    const a = await criarCliente();
    const setor = await criarSetor(a);
    const m = await criarMaquina(a, { setorId: setor.id });
    const gestor = await criarUsuario({ perfis: ['gestor'] });
    expect(
      await erroDoBanco(
        comoApp(gestor.id, (tx) =>
          tx.update(unidades).set({ ativo: false }).where(eq(unidades.id, a.unidadeId)),
        ),
      ),
    ).toMatch(/unidades_com_maquinas_ativas/);
    expect(
      await erroDoBanco(
        comoApp(gestor.id, (tx) =>
          tx.update(setores).set({ ativo: false }).where(eq(setores.id, setor.id)),
        ),
      ),
    ).toMatch(/setores_com_maquinas_ativas/);

    await comoApp(gestor.id, (tx) =>
      tx.update(maquinas).set({ ativo: false }).where(eq(maquinas.id, m.id)),
    );
    await comoApp(gestor.id, (tx) =>
      tx.update(unidades).set({ ativo: false }).where(eq(unidades.id, a.unidadeId)),
    );
  });
});

describe('machine events written by the database (criterion 6)', () => {
  it('records user, AnyDesk, system and IP changes with old and new values, and the author', async () => {
    const a = await criarCliente();
    const m = await criarMaquina(a, { usuarioAtual: 'maria', anydeskId: '111111111' });
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    await comoApp(t.id, (tx) =>
      tx
        .update(maquinas)
        .set({
          usuarioAtual: 'joao',
          anydeskId: '222222222',
          sistemaOperacional: 'Windows 11',
          ipInterno: '10.0.0.5',
        })
        .where(eq(maquinas.id, m.id)),
    );
    const ev = await owner.db
      .select()
      .from(eventosMaquina)
      .where(eq(eventosMaquina.maquinaId, m.id));
    const porTipo = Object.fromEntries(ev.map((e) => [e.tipo, e]));
    expect(porTipo.maquina_criada).toBeDefined();
    expect(porTipo.troca_usuario).toMatchObject({
      autorId: t.id,
      dadosAnteriores: { usuario_atual: 'maria' },
      dadosNovos: { usuario_atual: 'joao' },
    });
    expect(porTipo.troca_anydesk?.dadosAnteriores).toEqual({ anydesk_id: '111111111' });
    expect(porTipo.troca_sistema?.dadosNovos).toEqual({ sistema_operacional: 'Windows 11' });
    expect(porTipo.troca_ip?.dadosNovos).toEqual({ ip_interno: '10.0.0.5' });
  });

  it('records deactivation and reactivation', async () => {
    const a = await criarCliente();
    const m = await criarMaquina(a);
    const g = await criarUsuario({ perfis: ['gestor'] });
    for (const ativo of [false, true]) {
      await comoApp(g.id, (tx) => tx.update(maquinas).set({ ativo }).where(eq(maquinas.id, m.id)));
    }
    const tipos = (
      await owner.db.select().from(eventosMaquina).where(eq(eventosMaquina.maquinaId, m.id))
    ).map((e) => e.tipo);
    expect(tipos).toEqual(expect.arrayContaining(['maquina_desativada', 'maquina_reativada']));
  });
});

describe('operational vs management fields (trigger)', () => {
  it('a technician cannot change patrimonio, even bypassing the API', async () => {
    const a = await criarCliente();
    const m = await criarMaquina(a, { patrimonio: 'PAT-1' });
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    for (const campos of [
      { patrimonio: 'PAT-2' },
      { serial: 'X' },
      { nome: 'Outro' },
      { ativo: false },
      { notaFiscal: 'NF' },
      { garantiaAte: '2030-01-01' },
    ]) {
      expect(
        await erroDoBanco(
          comoApp(t.id, (tx) => tx.update(maquinas).set(campos).where(eq(maquinas.id, m.id))),
        ),
        JSON.stringify(campos),
      ).toMatch(/maquina_campo_de_gestao/);
    }
  });

  it('a technician can change operational fields; a manager can change everything', async () => {
    const a = await criarCliente();
    const setor = await criarSetor(a);
    const m = await criarMaquina(a);
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    await comoApp(t.id, (tx) =>
      tx
        .update(maquinas)
        .set({ usuarioAtual: 'ana', setorId: setor.id, ipInterno: '10.0.0.9' })
        .where(eq(maquinas.id, m.id)),
    );
    const g = await criarUsuario({ perfis: ['gestor'] });
    await comoApp(g.id, (tx) =>
      tx.update(maquinas).set({ patrimonio: 'PAT-9' }).where(eq(maquinas.id, m.id)),
    );
    const [salvo] = await owner.db.select().from(maquinas).where(eq(maquinas.id, m.id));
    expect(salvo).toMatchObject({ usuarioAtual: 'ana', patrimonio: 'PAT-9' });
  });

  it('agent fields are read-only for the application, even for admins', async () => {
    const a = await criarCliente();
    const m = await criarMaquina(a);
    const adm = await criarUsuario({ perfis: ['admin'] });
    expect(
      await erroDoBanco(
        comoApp(adm.id, (tx) =>
          tx.update(maquinas).set({ ultimoContatoEm: new Date() }).where(eq(maquinas.id, m.id)),
        ),
      ),
    ).toMatch(/maquina_campo_somente_leitura/);
  });

  it('a technician cannot create machines', async () => {
    const a = await criarCliente();
    const t = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    expect(
      await erroDoBanco(
        comoApp(t.id, (tx) =>
          tx.insert(maquinas).values({ clienteId: a.id, unidadeId: a.unidadeId, nome: 'PC' }),
        ),
      ),
    ).toMatch(/row-level security/);
  });
});

describe('history tables are insert-only (criterion 13)', () => {
  it('eventos_maquina and auditoria reject UPDATE, DELETE and TRUNCATE', async () => {
    const a = await criarCliente();
    await criarMaquina(a);
    const adm = await criarUsuario({ perfis: ['admin'] });
    for (const tabela of ['eventos_maquina', 'auditoria']) {
      for (const comando of [
        `update ${tabela} set id = id`,
        `delete from ${tabela}`,
        `truncate ${tabela}`,
      ]) {
        expect(
          await erroDoBanco(comoApp(adm.id, (tx) => tx.execute(sql.raw(comando)))),
          comando,
        ).toMatch(/permission denied/);
      }
    }
  });

  it('records cannot be physically deleted by the application (logical deletion only)', async () => {
    const a = await criarCliente();
    const adm = await criarUsuario({ perfis: ['admin'] });
    for (const tabela of ['clientes', 'unidades', 'setores', 'maquinas', 'contratos', 'tags']) {
      expect(
        await erroDoBanco(comoApp(adm.id, (tx) => tx.execute(sql.raw(`delete from ${tabela}`)))),
        tabela,
      ).toMatch(/permission denied/);
    }
    expect(a).toBeDefined();
  });
});

describe('audit details (criterion 7, database level)', () => {
  it('rejects AnyDesk or internal notes values in alteracoes', async () => {
    for (const campo of ['anydesk_id', 'observacoes_internas']) {
      const erro = await erroDoBanco(
        comoApp(null, (tx) =>
          tx.insert(auditoria).values({
            acao: 'maquina_alterada',
            detalhes: { alteracoes: [{ campo, antes: '1', depois: '2' }] },
          }),
        ),
      );
      expect(erro).toMatch(/auditoria_detalhes_chaves/);
    }
    await comoApp(null, (tx) =>
      tx.insert(auditoria).values({
        acao: 'maquina_alterada',
        detalhes: { alteracoes: [{ campo: 'anydesk_id', alterado: true }] },
      }),
    );
  });
});
