// The heartbeat tells the agent when there is a stable version different from its own (David, 2026-11-06: "a atualização do agente não
// deveria ser mais rápida?"), so the agent asks for the update at once instead of waiting for its timer. It is only a HINT with the
// version number: the agent still asks for the signed offer, checks the signature and decides; the system still never compares or pushes.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assinarArquivo, gerarParDeChaves, verificarPublicacao } from '../src/agente/assinatura.js';
import { gravarVersao } from '../src/agente/publicacao.js';
import { AgenteFalso, gerarCodigo } from './helpers/agente-falso.js';
import {
  criarAppTeste,
  ORIGEM,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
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

const chaves = gerarParDeChaves();
let admin: Cookies;
let agente: AgenteFalso;

async function publicar(versao: string): Promise<string> {
  const conteudo = Buffer.from(`programa-${versao}-`.repeat(40));
  const assinado = assinarArquivo(conteudo, versao, chaves.privadaPem);
  const r = verificarPublicacao(assinado, conteudo, [chaves.publicaBase64]);
  if (!r.ok) throw new Error(r.motivo);
  return gravarVersao(owner.pool, r.manifesto, assinado, conteudo, 'teste@computador');
}

const definir = (versaoId: string | null) =>
  t.app.inject({
    method: 'PUT',
    url: '/api/agente/distribuicao/windows-amd64',
    payload: { versaoId, motivo: 'liberar para as máquinas' },
    cookies: admin,
    headers: { origin: ORIGEM },
  });

beforeEach(async () => {
  await limparBanco();
  const c = await criarCliente('Hospital A');
  const m = await criarMaquina(c, { nome: 'PC-A' });
  admin = (await usuarioLogado(t.app, { perfis: ['admin'] })).cookies;
  const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] })).cookies;
  agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, m.id));
});

describe('o aviso no batimento', () => {
  it('sem versão estável (distribuição pausada ou nunca definida) o batimento continua igual: só { ok: true }', async () => {
    const r = await agente.batimento({ versao: '0.1.0' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true });
  });

  it('com uma versão estável diferente da do agente, o batimento traz a versão no aviso', async () => {
    expect((await definir(await publicar('0.9.0'))).statusCode).toBe(200);
    const r = await agente.batimento({ versao: '0.1.0' });
    expect(r.json()).toEqual({ ok: true, atualizacao: { versao: '0.9.0' } });
  });

  it('quando o agente já roda a versão estável, não há aviso', async () => {
    await definir(await publicar('0.9.0'));
    expect((await agente.batimento({ versao: '0.9.0' })).json()).toEqual({ ok: true });
  });

  it('pausar a distribuição tira o aviso na hora', async () => {
    await definir(await publicar('0.9.0'));
    expect((await agente.batimento({ versao: '0.1.0' })).json()).toHaveProperty('atualizacao');
    expect((await definir(null)).statusCode).toBe(200);
    expect((await agente.batimento({ versao: '0.1.0' })).json()).toEqual({ ok: true });
  });

  it('o aviso segue a troca da versão estável', async () => {
    const a = await publicar('0.9.0');
    const b = await publicar('0.9.1');
    await definir(a);
    expect((await agente.batimento({ versao: '0.1.0' })).json().atualizacao.versao).toBe('0.9.0');
    await definir(b);
    expect((await agente.batimento({ versao: '0.1.0' })).json().atualizacao.versao).toBe('0.9.1');
  });

  it('só leva o número da versão: nenhum manifesto, assinatura, arquivo ou caminho', async () => {
    await definir(await publicar('0.9.0'));
    const r = await agente.batimento({ versao: '0.1.0' });
    expect(Object.keys(r.json().atualizacao)).toEqual(['versao']);
    expect(r.body).not.toMatch(/manifesto|assinatura|sha256|arquivo/i);
  });

  it('quem não é um agente conhecido não recebe aviso nenhum (401 como antes)', async () => {
    await definir(await publicar('0.9.0'));
    const r = await agente.batimento(
      { versao: '0.1.0' },
      { authorization: 'Bearer token-que-nao-existe' },
    );
    expect(r.statusCode).toBe(401);
    expect(r.body).not.toContain('0.9.0');
  });
});
