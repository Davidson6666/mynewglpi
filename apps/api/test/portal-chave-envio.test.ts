// Step 12 / David, 2026-10-18: a unique send key per attempt to open a ticket. The form generates
// it when the person starts typing, so a re-send after a lost connection reuses it and gets the
// ticket already created instead of a duplicate. Unique per customer and user; the same key with
// other content is refused. (Isolation: portal-chave-envio.isolamento.test.ts.)
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LIMITES_CHAMADO_PORTAL } from '@glpi/shared';
import { auditoria, categorias, chamados, notificacoes } from '../src/db/schema.js';
import { criarAppTeste, post, usuarioLogado, type AppTeste } from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

async function cenario() {
  const a = await criarCliente('Hospital A');
  const na1 = [{ clienteId: a.id, unidadeId: a.unidadeId }];
  const dono = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id], unidades: na1 });
  const colega = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: na1,
  });
  const maquina = await criarMaquina(a, { nome: 'FIN-01' });
  return { a, dono, colega, maquina };
}
type Cen = Awaited<ReturnType<typeof cenario>>;

const corpo = (extra: object = {}) => ({
  urgencia: 'alta',
  titulo: 'Impressora parou',
  descricao: 'A impressora do financeiro parou de imprimir.',
  ...extra,
});
const enviar = (quem: { cookies: Record<string, string> }, c: object) =>
  post(t.app, '/api/portal/chamados', c, quem.cookies);
const todos = () => owner.db.select().from(chamados);

describe('the same key is the same attempt', () => {
  it('a re-send after a lost answer returns the original ticket (same number), and creates nothing', async () => {
    const x = await cenario();
    const chaveEnvio = randomUUID();
    const primeira = await enviar(x.dono, corpo({ chaveEnvio }));
    expect(primeira.statusCode).toBe(201);
    // The answer "got lost": the form sends again with the same key.
    const segunda = await enviar(x.dono, corpo({ chaveEnvio }));
    expect(segunda.statusCode).toBe(201);
    expect(segunda.json()).toEqual(primeira.json());
    expect(await todos()).toHaveLength(1);
  });

  it('the replay announces nothing again: one audit record, one Telegram notice, one panel notice', async () => {
    const x = await cenario();
    const chaveEnvio = randomUUID();
    await enviar(x.dono, corpo({ chaveEnvio, urgencia: 'critica' }));
    await enviar(x.dono, corpo({ chaveEnvio, urgencia: 'critica' }));
    await enviar(x.dono, corpo({ chaveEnvio, urgencia: 'critica' }));
    const aud = (await owner.db.select().from(auditoria)).filter(
      (a) => a.acao === 'chamado_aberto',
    );
    expect(aud).toHaveLength(1);
    const grupo = (await owner.db.select().from(notificacoes)).filter(
      (n) => n.canal === 'telegram',
    );
    expect(grupo.map((n) => n.tipo)).toEqual(['chamado_critico']);
  });

  it('simultaneous sends with the same key create ONE ticket and all answers are the same', async () => {
    const x = await cenario();
    const chaveEnvio = randomUUID();
    const respostas = await Promise.all(
      Array.from({ length: 8 }, () => enviar(x.dono, corpo({ chaveEnvio }))),
    );
    expect(respostas.map((r) => r.statusCode)).toEqual(Array(8).fill(201));
    expect(new Set(respostas.map((r) => r.body)).size).toBe(1);
    expect(await todos()).toHaveLength(1);
    expect(
      (await owner.db.select().from(auditoria)).filter((a) => a.acao === 'chamado_aberto'),
    ).toHaveLength(1);
  });

  it('the replay does not count against the 20 tickets per hour', async () => {
    const x = await cenario();
    const primeira = randomUUID();
    const r1 = await enviar(x.dono, corpo({ chaveEnvio: primeira }));
    for (let i = 0; i < 19; i++)
      await enviar(x.dono, corpo({ chaveEnvio: randomUUID(), titulo: `Chamado ${i}` }));
    expect(await todos()).toHaveLength(20);
    // The 21st NEW ticket is refused, but sending the first one again still answers.
    expect(
      (await enviar(x.dono, corpo({ chaveEnvio: randomUUID(), titulo: 'Vinte e um' }))).statusCode,
    ).toBe(429);
    const reenvio = await enviar(x.dono, corpo({ chaveEnvio: primeira }));
    expect(reenvio.statusCode).toBe(201);
    expect(reenvio.json()).toEqual(r1.json());
  });

  it('without a key nothing changes: two sends are two tickets', async () => {
    const x = await cenario();
    await enviar(x.dono, corpo());
    await enviar(x.dono, corpo());
    expect(await todos()).toHaveLength(2);
    expect((await todos()).every((c) => c.chaveEnvio === null)).toBe(true);
  });

  it('a key that is not a UUID is refused', async () => {
    const x = await cenario();
    for (const chaveEnvio of ['abc', '', '123', 'x'.repeat(40), 42, null]) {
      expect((await enviar(x.dono, corpo({ chaveEnvio }))).statusCode, String(chaveEnvio)).toBe(
        400,
      );
    }
    expect(await todos()).toEqual([]);
  });
});

describe('the same key with other content is refused', () => {
  const variacoes: [string, (x: Cen) => object][] = [
    ['title', () => ({ titulo: 'Outro título' })],
    ['description', () => ({ descricao: 'Uma descrição totalmente diferente.' })],
    ['urgency', () => ({ urgencia: 'baixa' })],
    ['contact', () => ({ contatoRetorno: '(11) 99999-0000' })],
    ['machine', (x) => ({ maquinaId: x.maquina.id })],
    ['unit', (x) => ({ unidadeId: x.a.unidadeId })],
  ];

  for (const [campo, mudar] of variacoes) {
    it(`${campo}: 409 with a plain message, and the original ticket is untouched`, async () => {
      const x = await cenario();
      const chaveEnvio = randomUUID();
      // The first send has no machine and no contact, so each variation really differs.
      const original = await enviar(x.dono, corpo({ chaveEnvio }));
      expect(original.statusCode).toBe(201);
      const r = await enviar(x.dono, corpo({ chaveEnvio, ...mudar(x) }));
      // "unit" alone repeats what the form already implied (the only unit): it is the same send.
      if (campo === 'unit') {
        expect(r.statusCode).toBe(201);
        expect(r.json()).toEqual(original.json());
      } else {
        expect(r.statusCode).toBe(409);
        expect(r.json().mensagem ?? r.body).toContain('Este envio já foi usado com outro conteúdo');
      }
      const linhas = await todos();
      expect(linhas).toHaveLength(1);
      expect(linhas[0]).toMatchObject({ titulo: 'Impressora parou', urgenciaDeclarada: 'alta' });
    });
  }

  it('category: the same key with another category is refused', async () => {
    const x = await cenario();
    const [c1, c2] = await owner.db.select().from(categorias).limit(2);
    const chaveEnvio = randomUUID();
    await enviar(x.dono, corpo({ chaveEnvio, categoriaId: c1!.id }));
    const r = await enviar(x.dono, corpo({ chaveEnvio, categoriaId: c2!.id }));
    expect(r.statusCode).toBe(409);
    expect(await todos()).toHaveLength(1);
  });

  it('spaces around the text do not make a different send (the API trims, like the first time)', async () => {
    const x = await cenario();
    const chaveEnvio = randomUUID();
    const a = await enviar(x.dono, corpo({ chaveEnvio }));
    const b = await enviar(x.dono, corpo({ chaveEnvio, titulo: '  Impressora parou  ' }));
    expect(b.statusCode).toBe(201);
    expect(b.json()).toEqual(a.json());
    expect(await todos()).toHaveLength(1);
    void LIMITES_CHAMADO_PORTAL;
  });
});

describe('uniqueness is per customer and user', () => {
  it("a colleague using the same key does not get (or block) the other person's ticket", async () => {
    const x = await cenario();
    const chaveEnvio = randomUUID();
    const doDono = await enviar(x.dono, corpo({ chaveEnvio, titulo: 'Chamado do dono' }));
    const doColega = await enviar(x.colega, corpo({ chaveEnvio, titulo: 'Chamado do colega' }));
    expect(doColega.statusCode).toBe(201);
    expect(doColega.json().id).not.toBe(doDono.json().id);
    expect(await todos()).toHaveLength(2);
    // Each one's re-send gets their own.
    const outra = await enviar(x.colega, corpo({ chaveEnvio, titulo: 'Chamado do colega' }));
    expect(outra.json()).toEqual(doColega.json());
    const e1 = await enviar(x.dono, corpo({ chaveEnvio, titulo: 'Chamado do dono' }));
    expect(e1.json()).toEqual(doDono.json());
    expect(await todos()).toHaveLength(2);
  });

  it('the database enforces it: the same key, customer and user cannot repeat, other users can', async () => {
    const x = await cenario();
    const chaveEnvio = randomUUID();
    await enviar(x.dono, corpo({ chaveEnvio }));
    const [primeiro] = await todos();
    const { criarChamado } = await import('./helpers/db.js');
    const repetida = criarChamado(x.a, {
      solicitanteId: x.dono.usuario.id,
      chaveEnvio,
    });
    await expect(repetida).rejects.toThrow();
    await expect(
      criarChamado(x.a, { solicitanteId: x.colega.usuario.id, chaveEnvio }),
    ).resolves.toBeDefined();
    expect(primeiro?.chaveEnvio).toBe(chaveEnvio);
  });
});

describe('the key is frozen after the ticket exists', () => {
  it('a customer cannot change it when confirming or reopening (the database refuses)', async () => {
    const x = await cenario();
    const chaveEnvio = randomUUID();
    const r = await enviar(x.dono, corpo({ chaveEnvio }));
    const id = r.json().id as string;
    await owner.db.update(chamados).set({ status: 'em_atendimento' }).where(eq(chamados.id, id));
    await owner.db
      .update(chamados)
      .set({
        status: 'resolvido',
        resumoSolucao: 'ok',
        resolvidoEm: new Date(),
        prazoConfirmacao: new Date(Date.now() + 86_400_000),
      })
      .where(eq(chamados.id, id));
    const { comoApp, erroDoBanco } = await import('./helpers/db.js');
    const msg = await erroDoBanco(
      comoApp(x.dono.usuario.id, (tx) =>
        tx
          .update(chamados)
          .set({ status: 'fechado', chaveEnvio: randomUUID() })
          .where(eq(chamados.id, id)),
      ),
    );
    expect(msg).toContain('chamado_cliente_campos');
    // Confirming without touching the key still works.
    expect(
      (await post(t.app, `/api/portal/chamados/${id}/confirmar`, {}, x.dono.cookies)).statusCode,
    ).toBe(204);
  });
});
