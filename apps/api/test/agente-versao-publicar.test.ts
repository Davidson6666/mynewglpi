// Publishing a signed agent release from the administrator's screen (David, 2026-11-05, migration 0046). The Render database takes no
// outside connection, so the publishing tool cannot reach production; the release now arrives through the system instead. It stays as
// safe as before where it matters: the server checks the Ed25519 signature against the public keys of AGENTE_CHAVES_PUBLICAS, the
// size and the SHA-256 BEFORE storing, the database repeats the permission and the hash, and every agent checks the signature again
// with the keys inside its own program. A stolen administrator session cannot make a valid signature. Publishing never makes a
// version the stable one.
import { sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assinarArquivo, gerarParDeChaves } from '../src/agente/assinatura.js';
import { AgenteFalso, gerarCodigo } from './helpers/agente-falso.js';
import {
  criarAppTeste,
  get,
  ORIGEM,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
} from './helpers/db.js';

const chaves = gerarParDeChaves();
const outra = gerarParDeChaves();
const programa = Buffer.from('programa-do-agente-0.19.0-'.repeat(200));

let t: AppTeste;
let semChaves: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({
    config: {
      LIMITE_PUBLICO_POR_MIN: 5000,
      LIMITE_AGENTE_POR_MIN: 5000,
      AGENTE_CHAVES_PUBLICAS: `${outra.publicaBase64},${chaves.publicaBase64}`,
    },
  });
  semChaves = await criarAppTeste({ config: { AGENTE_CHAVES_PUBLICAS: undefined } });
});
afterAll(async () => {
  await t.app.close();
  await semChaves.app.close();
  await encerrarConexoes();
});

let admin: Cookies;
beforeEach(async () => {
  await limparBanco();
  admin = (await usuarioLogado(t.app, { perfis: ['admin'] })).cookies;
});

function corpo(conteudo: Buffer = programa, versao = '0.19.0', privada = chaves.privadaPem) {
  const a = assinarArquivo(conteudo, versao, privada);
  return {
    manifesto: a.manifesto,
    assinatura: a.assinatura,
    arquivoBase64: conteudo.toString('base64'),
  };
}
const publicar = (cookies: Cookies, payload: object, app: AppTeste = t) =>
  app.app.inject({
    method: 'POST',
    url: '/api/agente/versoes',
    payload,
    cookies,
    headers: { origin: ORIGEM },
  });
const versoes = async () => (await owner.pool.query('select * from agente_versoes')).rows;
const arquivos = async () =>
  (await owner.pool.query('select versao_id, octet_length(conteudo) n from agente_arquivos')).rows;
const auditorias = async () =>
  (await owner.pool.query("select * from auditoria where acao = 'agente_versao_publicada'")).rows;

describe('publicar uma versão pela tela do administrador', () => {
  it('guarda a versão assinada e o arquivo, NÃO a torna estável, e registra na auditoria', async () => {
    const r = await publicar(admin, corpo());
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ versao: '0.19.0' });
    const [v] = await versoes();
    expect(v).toMatchObject({
      plataforma: 'windows-amd64',
      versao: '0.19.0',
      tamanho: programa.length,
    });
    expect(await arquivos()).toEqual([{ versao_id: v.id, n: programa.length }]);
    const dist = (await get(t.app, '/api/agente/distribuicao/windows-amd64', admin)).json<{
      versaoEstavelId: string | null;
      versoes: { id: string }[];
    }>();
    expect(dist.versoes.map((x) => x.id)).toContain(v.id);
    expect(dist.versaoEstavelId ?? null).toBeNull();
    const aud = await auditorias();
    expect(aud).toHaveLength(1);
    expect(aud[0]).toMatchObject({ entidade: 'agente_versoes', entidade_id: v.id });
  });

  it('a versão publicada aqui chega ao agente quando o administrador a marca como estável', async () => {
    const id = (await publicar(admin, corpo())).json<{ id: string }>().id;
    const c = await criarCliente('Hospital A');
    const m = await criarMaquina(c, { nome: 'PC-A' });
    const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] })).cookies;
    const agente = new AgenteFalso(t.app);
    await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, m.id));
    const estavel = await t.app.inject({
      method: 'PUT',
      url: '/api/agente/distribuicao/windows-amd64',
      payload: { versaoId: id, motivo: 'piloto no hospital' },
      cookies: admin,
      headers: { origin: ORIGEM },
    });
    expect(estavel.statusCode, estavel.body).toBe(200);
    const oferta = await agente.atualizacao();
    expect(oferta.statusCode).toBe(200);
    expect(oferta.json<{ manifesto: string }>().manifesto).toContain('"versao":"0.19.0"');
  });

  it('assinatura de uma chave que o servidor não conhece é recusada e nada é guardado', async () => {
    const estranha = gerarParDeChaves();
    const r = await publicar(admin, corpo(programa, '0.19.0', estranha.privadaPem));
    expect(r.statusCode).toBe(400);
    expect(r.json<{ mensagem: string }>().mensagem).toMatch(/assinatura/i);
    expect(await versoes()).toHaveLength(0);
    expect(await auditorias()).toHaveLength(0);
  });

  it('a chave de reserva também vale', async () => {
    const r = await publicar(admin, corpo(programa, '0.19.0', outra.privadaPem));
    expect(r.statusCode, r.body).toBe(201);
  });

  it('arquivo trocado, cortado ou manifesto mexido depois de assinado: recusado', async () => {
    const certo = corpo();
    const trocado = Buffer.from(programa);
    trocado[10] = trocado[10]! ^ 0xff;
    const casos = [
      { ...certo, arquivoBase64: trocado.toString('base64') },
      { ...certo, arquivoBase64: programa.subarray(1).toString('base64') },
      { ...certo, manifesto: certo.manifesto.replace('0.19.0', '0.19.1') },
      { ...certo, manifesto: ` ${certo.manifesto}` },
      { ...certo, assinatura: 'AAAA' },
    ];
    for (const c of casos) expect((await publicar(admin, c)).statusCode).toBe(400);
    expect(await versoes()).toHaveLength(0);
  });

  it('a mesma versão duas vezes é recusada (409)', async () => {
    expect((await publicar(admin, corpo())).statusCode).toBe(201);
    const outroArquivo = Buffer.from('outro-programa-0.19.0-'.repeat(120));
    expect((await publicar(admin, corpo(outroArquivo))).statusCode).toBe(409);
    expect(await versoes()).toHaveLength(1);
  });

  it('corpo estrito: campos a mais, faltando ou base64 inválido são recusados', async () => {
    const certo = corpo();
    for (const c of [
      { ...certo, estavel: true },
      { manifesto: certo.manifesto, assinatura: certo.assinatura },
      { ...certo, arquivoBase64: 'não é base64!!' },
      { ...certo, arquivoBase64: '' },
    ]) {
      expect((await publicar(admin, c)).statusCode).toBe(400);
    }
    expect(await versoes()).toHaveLength(0);
  });

  it('só o administrador publica: gestor, técnico e portal não conseguem', async () => {
    const c = await criarCliente('Hospital A');
    const quem = [
      (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies,
      (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] })).cookies,
      (await usuarioLogado(t.app, { perfis: ['cliente'], tipo: 'cliente', clientes: [c.id] }))
        .cookies,
    ];
    for (const cookies of quem) {
      expect((await publicar(cookies, corpo())).statusCode).toBeGreaterThanOrEqual(400);
    }
    expect(await versoes()).toHaveLength(0);
  });

  it('servidor sem as chaves públicas configuradas responde 503 e não guarda nada', async () => {
    const adminSemChaves = (await usuarioLogado(semChaves.app, { perfis: ['admin'] })).cookies;
    const r = await publicar(adminSemChaves, corpo(), semChaves);
    expect(r.statusCode).toBe(503);
    expect(await versoes()).toHaveLength(0);
  });

  it('o banco repete a regra: a função recusa quem não é administrador e um arquivo que não bate com o hash', async () => {
    const certo = corpo();
    const sha = createHash('sha256').update(programa).digest('hex');
    const gestorId = (await usuarioLogado(t.app, { perfis: ['gestor'] })).usuario.id;
    const adminId = (await usuarioLogado(t.app, { perfis: ['admin'] })).usuario.id;
    const chamar = (usuarioId: string, hash: string) =>
      comoApp(usuarioId, (tx) =>
        tx.execute(
          sql`select agente_versao_publicar('windows-amd64', '0.19.0', ${certo.manifesto}, ${certo.assinatura},
            ${programa.length}::integer, ${hash}, now(), ${programa}::bytea)`,
        ),
      );
    expect(await erroDoBanco(chamar(gestorId, sha))).toMatch(/sem_permissao/);
    expect(await erroDoBanco(chamar(adminId, 'a'.repeat(64)))).toMatch(/arquivo_invalido/);
    expect(await versoes()).toHaveLength(0);
    // The application role still cannot write the tables by itself.
    expect(
      await erroDoBanco(
        comoApp(adminId, (tx) =>
          tx.execute(sql`insert into agente_versoes (plataforma, versao, manifesto, assinatura, tamanho, sha256, emitido_em, publicado_por)
            values ('windows-amd64', '0.19.0', 'm', 'a', 1, ${sha}, now(), 'x')`),
        ),
      ),
    ).toMatch(/permission denied|permissão negada/);
  });
});
