// Stage 5, step 6 (docs/etapa-5.md, D7): the server side of the self-update. The system never holds the signing key: a release
// arrives signed (publishing tool), an administrator chooses the stable version, the agent is OFFERED only that one, and what
// happened is stored in an insert-only table and in the history of the machine.
import { PREFIXO_ASSINATURA_MANIFESTO, manifestoCanonico } from '@glpi/shared';
import { createHash, verify } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assinarArquivo,
  gerarParDeChaves,
  publicaDaPrivada,
  verificarPublicacao,
} from '../src/agente/assinatura.js';
import { gravarVersao } from '../src/agente/publicacao.js';
import { auditoria, eventosMaquina } from '../src/db/schema.js';
import { AgenteFalso, gerarCodigo } from './helpers/agente-falso.js';
import { criarAppTeste, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';
import { ORIGEM } from './helpers/app.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({ config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 } });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

const chaves = gerarParDeChaves();
const conteudoV2 = Buffer.from('programa-de-teste-versao-0.6.0-'.repeat(50));
const conteudoV3 = Buffer.from('programa-de-teste-versao-0.7.0-'.repeat(60));

let admin: Cookies;
let tecnico: Cookies;
let agente: AgenteFalso;
let maquinaId: string;

async function publicar(versao: string, conteudo: Buffer): Promise<string> {
  const assinado = assinarArquivo(conteudo, versao, chaves.privadaPem);
  const r = verificarPublicacao(assinado, conteudo, [chaves.publicaBase64]);
  if (!r.ok) throw new Error(r.motivo);
  return gravarVersao(owner.pool, r.manifesto, assinado, conteudo, 'teste@computador');
}

function definir(cookies: Cookies, versaoId: string | null, motivo = 'liberar para as máquinas de teste') {
  return t.app.inject({
    method: 'PUT',
    url: '/api/agente/distribuicao/windows-amd64',
    payload: { versaoId, motivo },
    cookies,
    headers: { origin: ORIGEM },
  });
}

beforeEach(async () => {
  await limparBanco();
  const c = await criarCliente('Hospital A');
  const m = await criarMaquina(c, { nome: 'PC-A' });
  maquinaId = m.id;
  admin = (await usuarioLogado(t.app, { perfis: ['admin'] })).cookies;
  tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] })).cookies;
  agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquinaId));
});

describe('a assinatura (a mesma que o agente em Go confere)', () => {
  it('assina e confere; qualquer alteração do texto, do arquivo ou da chave é recusada', () => {
    const assinado = assinarArquivo(conteudoV2, '0.6.0', chaves.privadaPem);
    expect(verificarPublicacao(assinado, conteudoV2, [chaves.publicaBase64])).toMatchObject({ ok: true });

    const outra = gerarParDeChaves();
    expect(verificarPublicacao(assinado, conteudoV2, [outra.publicaBase64])).toEqual({
      ok: false,
      motivo: 'assinatura_invalida',
    });
    // Two keys accepted (to be able to change the key): any of them is enough.
    expect(verificarPublicacao(assinado, conteudoV2, [outra.publicaBase64, chaves.publicaBase64]).ok).toBe(true);

    const adulterado = { ...assinado, manifesto: assinado.manifesto.replace('0.6.0', '0.9.0') };
    expect(verificarPublicacao(adulterado, conteudoV2, [chaves.publicaBase64])).toEqual({
      ok: false,
      motivo: 'assinatura_invalida',
    });
    expect(verificarPublicacao(assinado, Buffer.concat([conteudoV2, Buffer.from('x')]), [chaves.publicaBase64])).toEqual({
      ok: false,
      motivo: 'tamanho_diferente',
    });
    const mesmoTamanho = Buffer.from(conteudoV2);
    mesmoTamanho[0] = mesmoTamanho[0]! ^ 1;
    expect(verificarPublicacao(assinado, mesmoTamanho, [chaves.publicaBase64])).toEqual({
      ok: false,
      motivo: 'hash_diferente',
    });
  });

  it('o texto assinado tem que ser exatamente o canônico (espaços a mais ou chaves fora de ordem são recusados)', () => {
    const assinado = assinarArquivo(conteudoV2, '0.6.0', chaves.privadaPem);
    const bonito = JSON.stringify(JSON.parse(assinado.manifesto), null, 2);
    expect(verificarPublicacao({ ...assinado, manifesto: bonito }, conteudoV2, [chaves.publicaBase64])).toEqual({
      ok: false,
      motivo: 'manifesto_invalido',
    });
    expect(verificarPublicacao({ ...assinado, manifesto: 'nao é json' }, conteudoV2, [chaves.publicaBase64])).toEqual({
      ok: false,
      motivo: 'manifesto_invalido',
    });
  });

  it('a assinatura leva o prefixo de contexto: assinar só o texto do manifesto não vale', () => {
    const assinado = assinarArquivo(conteudoV2, '0.6.0', chaves.privadaPem);
    const m = JSON.parse(assinado.manifesto);
    expect(manifestoCanonico(m)).toBe(assinado.manifesto);
    // The signature does not verify over the bare text.
    const raw = Buffer.from(chaves.publicaBase64, 'base64');
    expect(raw).toHaveLength(32);
    expect(publicaDaPrivada(chaves.privadaPem)).toBe(chaves.publicaBase64);
    const semPrefixo = verify(
      null,
      Buffer.from(assinado.manifesto),
      // SPKI of the same key
      require_spki(raw),
      Buffer.from(assinado.assinatura, 'base64'),
    );
    expect(semPrefixo).toBe(false);
    expect(PREFIXO_ASSINATURA_MANIFESTO.endsWith('\n')).toBe(true);
  });
});

import { createPublicKey } from 'node:crypto';
function require_spki(raw: Buffer) {
  return createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]),
    format: 'der',
    type: 'spki',
  });
}

describe('o que o servidor oferece', () => {
  it('sem versão estável escolhida não oferece nada (204)', async () => {
    expect((await agente.atualizacao()).statusCode).toBe(204);
    await publicar('0.6.0', conteudoV2); // published, but nobody made it the stable one
    expect((await agente.atualizacao()).statusCode).toBe(204);
  });

  it('oferece exatamente o texto e a assinatura publicados, e só a versão estável', async () => {
    const v2 = await publicar('0.6.0', conteudoV2);
    await publicar('0.7.0', conteudoV3);
    expect((await definir(admin, v2)).statusCode).toBe(200);

    const r = await agente.atualizacao();
    expect(r.statusCode).toBe(200);
    const salvo = (await owner.pool.query('select manifesto, assinatura from agente_versoes where id = $1', [v2])).rows[0];
    expect(r.json()).toEqual({ manifesto: salvo.manifesto, assinatura: salvo.assinatura });

    const arq = await agente.arquivoDaAtualizacao('0.6.0');
    expect(arq.statusCode).toBe(200);
    expect(arq.headers['content-type']).toBe('application/octet-stream');
    expect(arq.rawPayload.equals(conteudoV2)).toBe(true);
    expect(createHash('sha256').update(arq.rawPayload).digest('hex')).toBe(JSON.parse(salvo.manifesto).sha256);

    // The version that is only published is not downloadable; neither is a version that does not exist.
    expect((await agente.arquivoDaAtualizacao('0.7.0')).statusCode).toBe(404);
    expect((await agente.arquivoDaAtualizacao('9.9.9')).statusCode).toBe(404);
  });

  it('pausar tira a oferta e o download na hora; escolher outra troca a oferta', async () => {
    const v2 = await publicar('0.6.0', conteudoV2);
    const v3 = await publicar('0.7.0', conteudoV3);
    await definir(admin, v2);
    expect((await agente.atualizacao()).statusCode).toBe(200);

    expect((await definir(admin, null, 'pausado por segurança')).statusCode).toBe(200);
    expect((await agente.atualizacao()).statusCode).toBe(204);
    expect((await agente.arquivoDaAtualizacao('0.6.0')).statusCode).toBe(404);

    await definir(admin, v3);
    const r = await agente.atualizacao();
    expect(JSON.parse(r.json().manifesto).versao).toBe('0.7.0');
    expect((await agente.arquivoDaAtualizacao('0.6.0')).statusCode).toBe(404);
    expect((await agente.arquivoDaAtualizacao('0.7.0')).rawPayload.equals(conteudoV3)).toBe(true);
  });

  it('a plataforma e a versão pedidas são validadas na borda', async () => {
    expect((await agente.atualizacao('linux-amd64')).statusCode).toBe(400);
    expect((await agente.arquivoDaAtualizacao('../../x')).statusCode).toBe(400);
    expect((await agente.arquivoDaAtualizacao('0.6.0-beta')).statusCode).toBe(400);
  });

  it('um token desconhecido ou de outra máquina não recebe nada (401) e a cópia de disco é revogada', async () => {
    const v2 = await publicar('0.6.0', conteudoV2);
    await definir(admin, v2);
    const semToken = new AgenteFalso(t.app);
    expect((await semToken.atualizacao()).statusCode).toBe(401);
    expect((await semToken.arquivoDaAtualizacao('0.6.0')).statusCode).toBe(401);

    const clone = agente.comoOutraMaquina('c'.repeat(64));
    expect((await clone.arquivoDaAtualizacao('0.6.0')).statusCode).toBe(401);
    // The real agent is now revoked too (a clone was detected).
    expect((await agente.atualizacao()).statusCode).toBe(401);
  });
});

describe('quem escolhe a versão estável', () => {
  it('só o administrador; o técnico não consegue nem ver a lista', async () => {
    const v2 = await publicar('0.6.0', conteudoV2);
    expect((await definir(tecnico, v2)).statusCode).toBe(403);
    expect(
      (await t.app.inject({ method: 'GET', url: '/api/agente/distribuicao/windows-amd64', cookies: tecnico })).statusCode,
    ).toBe(403);
    expect((await agente.atualizacao()).statusCode).toBe(204);
    expect((await definir(admin, v2)).statusCode).toBe(200);
  });

  it('versão que não existe é 404; o motivo é obrigatório; cada mudança vai para a auditoria com o motivo', async () => {
    const v2 = await publicar('0.6.0', conteudoV2);
    expect((await definir(admin, '11111111-1111-4111-8111-111111111111')).statusCode).toBe(404);
    expect((await definir(admin, v2, 'x')).statusCode).toBe(400);
    expect((await definir(admin, v2, 'liberar a 0.6.0 para todos')).statusCode).toBe(200);
    expect((await definir(admin, null, 'pausa de teste')).statusCode).toBe(200);
    const linhas = await owner.db.select().from(auditoria).where(eq(auditoria.acao, 'agente_distribuicao_alterada'));
    expect(linhas.map((l) => (l.detalhes as { motivo: string }).motivo).sort()).toEqual([
      'liberar a 0.6.0 para todos',
      'pausa de teste',
    ]);
    expect(JSON.stringify(linhas)).toContain('windows-amd64 0.6.0');
    expect(JSON.stringify(linhas)).toContain('windows-amd64 pausada');
  });

  it('a tela do administrador mostra as versões e qual é a estável', async () => {
    const v2 = await publicar('0.6.0', conteudoV2);
    await publicar('0.7.0', conteudoV3);
    await definir(admin, v2);
    const r = await t.app.inject({ method: 'GET', url: '/api/agente/distribuicao/windows-amd64', cookies: admin });
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.versaoEstavelId).toBe(v2);
    expect(d.versoes.map((v: { versao: string; estavel: boolean }) => [v.versao, v.estavel]).sort()).toEqual([
      ['0.6.0', true],
      ['0.7.0', false],
    ]);
    // Never the signed text, the signature or the file.
    expect(r.body).not.toContain('assinatura');
    expect(r.body).not.toContain('manifesto');
  });
});

describe('o resultado de uma tentativa', () => {
  const corpo = { versaoOrigem: '0.5.0', versaoAlvo: '0.6.0', resultado: 'aplicada', motivo: 'ok' };

  it('aplicada vira o evento "Agente atualizado" na ficha da máquina', async () => {
    expect((await agente.resultadoDaAtualizacao(corpo)).statusCode).toBe(200);
    const ev = await owner.db.select().from(eventosMaquina).where(eq(eventosMaquina.tipo, 'atualizacao_agente'));
    expect(ev).toHaveLength(1);
    expect(ev[0]?.maquinaId).toBe(maquinaId);
    expect(ev[0]?.dadosNovos).toEqual({ de: '0.5.0', para: '0.6.0', resultado: 'aplicada', motivo: 'ok' });
  });

  it('recusada e revertida viram "Atualização do agente recusada", com o motivo em código', async () => {
    await agente.resultadoDaAtualizacao({ ...corpo, resultado: 'recusada', motivo: 'assinatura_invalida' });
    await agente.resultadoDaAtualizacao({ ...corpo, resultado: 'revertida', motivo: 'nao_subiu_a_tempo' });
    const ev = await owner.db.select().from(eventosMaquina).where(eq(eventosMaquina.tipo, 'atualizacao_agente_recusada'));
    expect(ev.map((e) => (e.dadosNovos as { motivo: string }).motivo).sort()).toEqual([
      'assinatura_invalida',
      'nao_subiu_a_tempo',
    ]);
  });

  it('motivo fora da lista, versão com texto ou chave a mais são recusados na borda e nada é gravado', async () => {
    for (const ruim of [
      { ...corpo, motivo: 'C:\\Windows\\x' },
      { ...corpo, versaoAlvo: '0.6.0-rc1' },
      { ...corpo, resultado: 'talvez' },
      { ...corpo, maquinaId: '11111111-1111-4111-8111-111111111111' },
    ]) {
      expect((await agente.resultadoDaAtualizacao(ruim)).statusCode).toBe(400);
    }
    expect((await owner.pool.query('select count(*)::int as n from agente_atualizacoes')).rows[0].n).toBe(0);
  });

  it('no máximo 20 relatos por agente por dia: os de mais são aceitos e descartados', async () => {
    for (let i = 0; i < 25; i++) expect((await agente.resultadoDaAtualizacao(corpo)).statusCode).toBe(200);
    expect((await owner.pool.query('select count(*)::int as n from agente_atualizacoes')).rows[0].n).toBe(20);
  });

  it('sem token válido: 401 e nada é gravado', async () => {
    expect((await new AgenteFalso(t.app).resultadoDaAtualizacao(corpo)).statusCode).toBe(401);
    expect((await owner.pool.query('select count(*)::int as n from agente_atualizacoes')).rows[0].n).toBe(0);
  });

  it('a tela do administrador soma os resultados dos últimos 30 dias, sem nomes de máquina', async () => {
    await agente.resultadoDaAtualizacao(corpo);
    await agente.resultadoDaAtualizacao({ ...corpo, resultado: 'recusada', motivo: 'hash_diferente' });
    const r = await t.app.inject({ method: 'GET', url: '/api/agente/distribuicao/windows-amd64', cookies: admin });
    expect(r.json().ultimosResultados).toEqual(
      expect.arrayContaining([
        { resultado: 'aplicada', motivo: 'ok', total: 1 },
        { resultado: 'recusada', motivo: 'hash_diferente', total: 1 },
      ]),
    );
    expect(r.body).not.toContain('PC-A');
  });
});
