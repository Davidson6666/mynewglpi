// The legacy agent (David, 2026-11-06): a separate inventory-only agent for Windows 7 / Server 2008 R2. The server keeps the platform of
// each agent, offers it only the update of its own platform, and an agent that does not say a platform stays the regular one.
import type { PlataformaAgente } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assinarArquivo,
  gerarParDeChaves,
  plataformaDeArgumento,
  verificarPublicacao,
} from '../src/agente/assinatura.js';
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
const PLATAFORMA_LEGADA = 'windows-legado-386';

async function publicar(versao: string, plataforma: PlataformaAgente): Promise<string> {
  const conteudo = Buffer.from(`programa-${plataforma}-${versao}-`.repeat(40));
  const assinado = assinarArquivo(conteudo, versao, chaves.privadaPem, new Date(), plataforma);
  const r = verificarPublicacao(assinado, conteudo, [chaves.publicaBase64]);
  if (!r.ok) throw new Error(r.motivo);
  return gravarVersao(owner.pool, r.manifesto, assinado, conteudo, 'teste@computador');
}

function definir(cookies: Cookies, plataforma: string, versaoId: string | null) {
  return t.app.inject({
    method: 'PUT',
    url: `/api/agente/distribuicao/${plataforma}`,
    payload: { versaoId, motivo: 'teste do agente legado' },
    cookies,
    headers: { origin: ORIGEM },
  });
}

async function plataformaGravada(maquinaId: string): Promise<string> {
  const r = await owner.pool.query(
    'select plataforma from agentes where maquina_id = $1 and revogado_em is null',
    [maquinaId],
  );
  return r.rows[0].plataforma as string;
}

let admin: Cookies;
let tecnico: Cookies;
let clienteId: string;
let maquinaId: string;

beforeEach(async () => {
  await limparBanco();
  const c = await criarCliente('Hospital A');
  clienteId = c.id;
  const m = await criarMaquina(c, { nome: 'PC-A' });
  maquinaId = m.id;
  admin = (await usuarioLogado(t.app, { perfis: ['admin'] })).cookies;
  tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] })).cookies;
});

describe('a plataforma do agente', () => {
  it('registro sem plataforma grava a comum (agente atual não muda nada)', async () => {
    const agente = new AgenteFalso(t.app);
    await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquinaId));
    expect(await plataformaGravada(maquinaId)).toBe('windows-amd64');
  });

  it('registro com plataforma legada grava a plataforma enviada', async () => {
    const agente = new AgenteFalso(t.app, undefined, '1.0.0', PLATAFORMA_LEGADA);
    await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquinaId));
    expect(await plataformaGravada(maquinaId)).toBe(PLATAFORMA_LEGADA);
  });

  it('plataforma fora da lista é recusada com 400', async () => {
    const codigo = await gerarCodigo(t.app, tecnico, maquinaId);
    const r = await t.app.inject({
      method: 'POST',
      url: '/api/agente/registrar',
      payload: { codigo, impressao: 'a'.repeat(64), versao: '1.0.0', plataforma: 'windows-xp' },
    });
    expect(r.statusCode).toBe(400);
    expect(await owner.pool.query('select 1 from agentes')).toMatchObject({ rowCount: 0 });
  });
});

describe('cada agente só recebe a atualização da própria plataforma', () => {
  async function comDuasEstaveis() {
    const comum = await publicar('0.20.2', 'windows-amd64');
    const legado = await publicar('1.0.0', PLATAFORMA_LEGADA);
    expect((await definir(admin, 'windows-amd64', comum)).statusCode).toBe(200);
    expect((await definir(admin, PLATAFORMA_LEGADA, legado)).statusCode).toBe(200);
  }

  it('o aviso do batimento traz a versão estável da plataforma do próprio agente', async () => {
    await comDuasEstaveis();
    const legado = new AgenteFalso(t.app, undefined, '0.9.0', PLATAFORMA_LEGADA);
    await legado.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquinaId));
    const r = await legado.batimento({ versao: '0.9.0' });
    expect(r.json()).toEqual({ ok: true, atualizacao: { versao: '1.0.0' } });
  });

  it('o agente comum continua recebendo a estável da plataforma comum', async () => {
    await comDuasEstaveis();
    const comum = new AgenteFalso(t.app, undefined, '0.20.0');
    await comum.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquinaId));
    const r = await comum.batimento({ versao: '0.20.0' });
    expect(r.json()).toEqual({ ok: true, atualizacao: { versao: '0.20.2' } });
  });

  it('o agente legado pedindo a oferta ou o arquivo da plataforma comum não recebe nada', async () => {
    await comDuasEstaveis();
    const legado = new AgenteFalso(t.app, undefined, '0.9.0', PLATAFORMA_LEGADA);
    await legado.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquinaId));
    expect((await legado.atualizacao('windows-amd64')).statusCode).toBe(204);
    expect((await legado.arquivoDaAtualizacao('0.20.2', 'windows-amd64')).statusCode).toBe(404);
    // And it does receive its own.
    expect((await legado.atualizacao(PLATAFORMA_LEGADA)).statusCode).toBe(200);
    expect((await legado.arquivoDaAtualizacao('1.0.0', PLATAFORMA_LEGADA)).statusCode).toBe(200);
  });

  it('o agente comum pedindo a oferta ou o arquivo da plataforma legada não recebe nada', async () => {
    await comDuasEstaveis();
    const comum = new AgenteFalso(t.app, undefined, '0.20.0');
    await comum.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquinaId));
    expect((await comum.atualizacao(PLATAFORMA_LEGADA)).statusCode).toBe(204);
    expect((await comum.arquivoDaAtualizacao('1.0.0', PLATAFORMA_LEGADA)).statusCode).toBe(404);
    expect((await comum.atualizacao('windows-amd64')).statusCode).toBe(200);
  });

  it('o administrador escolhe a estável de cada plataforma, e uma versão de outra plataforma é recusada', async () => {
    const comum = await publicar('0.20.2', 'windows-amd64');
    const r = await definir(admin, PLATAFORMA_LEGADA, comum);
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
  });
});

describe('a ferramenta de assinatura aceita a plataforma', () => {
  it('sem --plataforma é a comum; com uma plataforma da lista, ela; fora da lista, recusa', () => {
    expect(plataformaDeArgumento(undefined)).toBe('windows-amd64');
    expect(plataformaDeArgumento('windows-legado-386')).toBe('windows-legado-386');
    expect(plataformaDeArgumento('windows-legado-amd64')).toBe('windows-legado-amd64');
    expect(() => plataformaDeArgumento('windows-xp')).toThrow(/windows-legado-386/);
  });

  it('o manifesto assinado para o legado leva a plataforma e só vale para ela', () => {
    const conteudo = Buffer.from('programa-legado-'.repeat(30));
    const assinado = assinarArquivo(
      conteudo,
      '1.0.0',
      chaves.privadaPem,
      new Date(),
      'windows-legado-386',
    );
    expect(JSON.parse(assinado.manifesto).plataforma).toBe('windows-legado-386');
    const r = verificarPublicacao(assinado, conteudo, [chaves.publicaBase64]);
    expect(r.ok && r.manifesto.plataforma).toBe('windows-legado-386');
  });
});
