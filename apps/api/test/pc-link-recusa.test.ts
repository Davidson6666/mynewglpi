// The portal of a computer, when the link is REFUSED (David, 2026-11-09): the answer to the browser stays the same four words for every
// cause (so nobody can probe which one it was), but the server now writes ONE log line with the real reason, so a shop-floor problem
// ("the shortcut shows 'venceu ou já foi usado'") can be told apart in the logs: unknown, expired, another browser, or access off.
// The line never carries the link, its hash or the device cookie; it says only whether the browser SENT a device cookie.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { linksPc, usuarios } from '../src/db/schema.js';
import { AgenteFalso, gerarCodigo } from './helpers/agente-falso.js';
import { criarAppTeste, post, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({
    config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

let agente: AgenteFalso;
let maquinaId: string;
beforeEach(async () => {
  await limparBanco();
  const a = await criarCliente('Hospital A');
  const tecnico: Cookies = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] }))
    .cookies;
  const maquina = await criarMaquina(a, { nome: 'PC-RECEPCAO' });
  maquinaId = maquina.id;
  agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquina.id));
  t.logs.length = 0;
});

const tokenNovo = async () =>
  (await agente.linkPc()).json<{ url: string }>().url.split('#token=')[1]!;
const entrar = (token: string, cookies?: Cookies) =>
  post(t.app, '/api/pc/entrar', { token }, cookies);

interface Linha {
  msg?: string;
  motivo?: string;
  segundos?: number | null;
  maquinaId?: string | null;
  temCookieDeDispositivo?: boolean;
}
/** The "link refused" lines of the log, parsed. */
const recusas = (): Linha[] =>
  t.logs
    .flatMap((c) => c.split('\n'))
    .filter((l) => l.includes('pc link refused'))
    .map((l) => JSON.parse(l) as Linha);

describe('o motivo da recusa fica no log, e só lá', () => {
  it('link desconhecido', async () => {
    const r = await entrar('x'.repeat(43));
    expect(r.statusCode).toBe(400);
    expect(recusas()).toMatchObject([{ motivo: 'desconhecido', temCookieDeDispositivo: false }]);
  });

  it('outro navegador: o link já foi usado por um navegador que guardou o cookie de dispositivo', async () => {
    const token = await tokenNovo();
    const primeira = await entrar(token);
    expect(primeira.statusCode).toBe(204);
    expect(recusas()).toEqual([]); // a use that works writes no refusal
    // A browser that does NOT hold the cookie (it was not kept, or it is another browser).
    const segunda = await entrar(token);
    expect(segunda.statusCode).toBe(400);
    expect(recusas()).toMatchObject([
      { motivo: 'outro_navegador', maquinaId, temCookieDeDispositivo: false },
    ]);
    expect(recusas()[0]?.segundos).toBeGreaterThanOrEqual(0);
  });

  it('outro navegador que manda um cookie de dispositivo diferente também é dito, com o cookie marcado como enviado', async () => {
    const token = await tokenNovo();
    await entrar(token);
    const r = await entrar(token, { glpi_dispositivo: 'outro-cookie-qualquer' });
    expect(r.statusCode).toBe(400);
    expect(recusas()).toMatchObject([{ motivo: 'outro_navegador', temCookieDeDispositivo: true }]);
  });

  it('vencido: diz há quantos segundos', async () => {
    const token = await tokenNovo();
    await owner.db.update(linksPc).set({ expiraEm: new Date(Date.now() - 90_000) });
    const r = await entrar(token);
    expect(r.statusCode).toBe(400);
    const [linha] = recusas();
    expect(linha).toMatchObject({ motivo: 'vencido', maquinaId });
    expect(linha?.segundos).toBeGreaterThanOrEqual(89);
  });

  it('acesso do computador desligado: o link existe e vale, mas o usuário da máquina está inativo', async () => {
    const token = await tokenNovo();
    await owner.db.update(usuarios).set({ ativo: false });
    const r = await entrar(token);
    expect(r.statusCode).toBe(400);
    expect(recusas()).toMatchObject([{ motivo: 'acesso_desligado', maquinaId }]);
  });

  it('a resposta ao navegador continua igual para todos os motivos, e o log nunca leva o link nem o cookie', async () => {
    const token = await tokenNovo();
    await entrar(token);
    const outro = await entrar(token, { glpi_dispositivo: 'cookie-secreto-do-teste' });
    const desconhecido = await entrar('y'.repeat(43));
    expect(outro.body).toBe(desconhecido.body);
    const tudo = t.logs.join('\n');
    expect(tudo).not.toContain(token);
    expect(tudo).not.toContain('cookie-secreto-do-teste');
    expect(tudo).not.toContain('y'.repeat(43));
    // Not even its hash: the hash is what the database keeps.
    const [l] = await owner.db.select().from(linksPc);
    expect(tudo).not.toContain(l?.tokenHash ?? 'sem-hash');
  });
});
