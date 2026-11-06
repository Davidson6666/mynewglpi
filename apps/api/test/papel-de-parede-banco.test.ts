// The wallpaper actions in the database (David, 2026-11-06; migration 0056): the images are kept per customer, only a function writes
// them, the application role never reads the content, an action takes only an image of the customer of its machine, and the agent
// gets the image only through an action of its OWN machine that was handed to it and is still open.
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashToken } from '../src/seguranca/tokens.js';
import { AgenteFalso, IMPRESSAO_B, gerarCodigo } from './helpers/agente-falso.js';
import { criarAppTeste, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
} from './helpers/db.js';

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

const IMAGEM = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.from('imagem-de-teste-'.repeat(20)),
]);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let maquinaA: { id: string };
let maquinaB: { id: string };
let gestor: { usuario: { id: string }; cookies: Cookies };
let tecnicoA: { usuario: { id: string } };
let tecnicoSemPermissao: { usuario: { id: string } };
let agenteA: AgenteFalso;
let agenteB: AgenteFalso;

async function guardar(usuarioId: string, cliente: string, conteudo = IMAGEM): Promise<string> {
  const r = await comoApp(usuarioId, (tx) =>
    tx.execute<{ r: string }>(
      sql`select papel_de_parede_guardar(${cliente}::uuid, ${sha(conteudo)}, 'image/jpeg', ${conteudo}) as r`,
    ),
  );
  return r.rows[0]!.r;
}

function pedir(
  usuarioId: string,
  maquina: string,
  imagem: string | null,
  estilo: string | null,
  acao = 'papel_de_parede_aplicar',
) {
  return comoApp(usuarioId, (tx) =>
    tx.execute<{ r: string }>(
      sql`select acao_remota_pedir(${maquina}::uuid, ${acao}, null::integer, null, false, false, null, ${imagem}::uuid, ${estilo}) as r`,
    ),
  );
}

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  maquinaA = await criarMaquina(a, { nome: 'PC-A' });
  maquinaB = await criarMaquina(b, { nome: 'PC-B' });
  await owner.pool.query('update clientes set acoes_remotas_ativas = true');
  gestor = await usuarioLogado(t.app, { perfis: ['gestor'] });
  tecnicoA = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [a.id],
    individuais: [{ permissao: 'executar_acoes_remotas', concedida: true }],
  });
  tecnicoSemPermissao = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id, b.id] });
  agenteA = new AgenteFalso(t.app);
  await agenteA.registrarOuFalhar(await gerarCodigo(t.app, gestor.cookies, maquinaA.id));
  expect((await agenteA.batimento()).statusCode).toBe(200);
  agenteB = new AgenteFalso(t.app, IMPRESSAO_B);
  await agenteB.registrarOuFalhar(await gerarCodigo(t.app, gestor.cookies, maquinaB.id));
  expect((await agenteB.batimento()).statusCode).toBe(200);
});

describe('guardar a imagem', () => {
  it('a aplicação nem lê o conteúdo nem grava direto na tabela', async () => {
    const id = await guardar(gestor.usuario.id, a.id);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      await erroDoBanco(
        comoApp(gestor.usuario.id, (tx) => tx.execute(sql`select conteudo from papeis_de_parede`)),
      ),
    ).toMatch(/permission denied/i);
    expect(
      await erroDoBanco(
        comoApp(gestor.usuario.id, (tx) =>
          tx.execute(
            sql`insert into papeis_de_parede (cliente_id, sha256, tipo, tamanho, conteudo) values (${a.id}::uuid, ${sha(IMAGEM)}, 'image/jpeg', 10, ${IMAGEM})`,
          ),
        ),
      ),
    ).toMatch(/permission denied/i);
    // The metadata is readable by the team.
    const m = await comoApp(gestor.usuario.id, (tx) =>
      tx.execute<{ tamanho: number }>(sql`select tamanho from papeis_de_parede`),
    );
    expect(m.rows[0]?.tamanho).toBe(IMAGEM.length);
  });

  it('a mesma imagem do mesmo cliente devolve o mesmo id; a de outro cliente é outra linha', async () => {
    const um = await guardar(gestor.usuario.id, a.id);
    expect(await guardar(gestor.usuario.id, a.id)).toBe(um);
    expect(await guardar(gestor.usuario.id, b.id)).not.toBe(um);
  });

  it('só quem tem a permissão e vê o cliente guarda', async () => {
    expect(await erroDoBanco(guardar(tecnicoSemPermissao.usuario.id, a.id))).toMatch(
      /sem_permissao/,
    );
    expect(await erroDoBanco(guardar(tecnicoA.usuario.id, b.id))).toMatch(/sem_permissao/);
    expect(await guardar(tecnicoA.usuario.id, a.id)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('recusa soma que não bate com o conteúdo, vazio e tipo fora da lista', async () => {
    const erro = (sha256: string, tipo: string, conteudo: Buffer) =>
      erroDoBanco(
        comoApp(gestor.usuario.id, (tx) =>
          tx.execute(
            sql`select papel_de_parede_guardar(${a.id}::uuid, ${sha256}, ${tipo}, ${conteudo})`,
          ),
        ),
      );
    expect(await erro('0'.repeat(64), 'image/jpeg', IMAGEM)).toMatch(/papel_invalido/);
    expect(await erro(sha(Buffer.alloc(0)), 'image/jpeg', Buffer.alloc(0))).toMatch(
      /papel_invalido/,
    );
    expect(await erro(sha(IMAGEM), 'image/gif', IMAGEM)).toMatch(/papel_invalido/);
  });

  it('um usuário de cliente nunca enxerga a tabela', async () => {
    await guardar(gestor.usuario.id, a.id);
    const cliente = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const r = await comoApp(cliente.usuario.id, (tx) =>
      tx.execute(sql`select id from papeis_de_parede`),
    );
    expect(r.rows).toHaveLength(0);
  });
});

describe('pedir a ação', () => {
  it('aplicar com a imagem do cliente da máquina cria a ação com imagem e estilo', async () => {
    const imagem = await guardar(gestor.usuario.id, a.id);
    const r = await pedir(gestor.usuario.id, maquinaA.id, imagem, 'preencher');
    const acao = await owner.pool.query(
      'select acao, imagem_id, estilo from acoes_remotas where id = $1',
      [r.rows[0]!.r],
    );
    expect(acao.rows[0]).toMatchObject({
      acao: 'papel_de_parede_aplicar',
      imagem_id: imagem,
      estilo: 'preencher',
    });
  });

  it('a imagem de OUTRO cliente é recusada, e nada é gravado', async () => {
    const deB = await guardar(gestor.usuario.id, b.id);
    expect(await erroDoBanco(pedir(gestor.usuario.id, maquinaA.id, deB, 'preencher'))).toMatch(
      /imagem_de_outro_cliente/,
    );
    expect((await owner.pool.query('select count(*)::int as n from acoes_remotas')).rows[0].n).toBe(
      0,
    );
  });

  it('estilo fora da lista, aplicar sem imagem e ler com imagem são recusados', async () => {
    const imagem = await guardar(gestor.usuario.id, a.id);
    expect(await erroDoBanco(pedir(gestor.usuario.id, maquinaA.id, imagem, 'girar'))).toMatch(
      /acao_invalida/,
    );
    expect(await erroDoBanco(pedir(gestor.usuario.id, maquinaA.id, null, 'preencher'))).toMatch(
      /acao_invalida/,
    );
    expect(await erroDoBanco(pedir(gestor.usuario.id, maquinaA.id, imagem, null))).toMatch(
      /acao_invalida/,
    );
    expect(
      await erroDoBanco(pedir(gestor.usuario.id, maquinaA.id, imagem, null, 'papel_de_parede_ler')),
    ).toMatch(/acao_invalida/);
    expect(
      await erroDoBanco(
        pedir(gestor.usuario.id, maquinaA.id, imagem, 'preencher', 'rede_limpar_dns'),
      ),
    ).toMatch(/acao_invalida/);
  });

  it('ler não leva parâmetro e fica registrada', async () => {
    const r = await pedir(gestor.usuario.id, maquinaA.id, null, null, 'papel_de_parede_ler');
    const acao = await owner.pool.query(
      'select acao, imagem_id, estilo from acoes_remotas where id = $1',
      [r.rows[0]!.r],
    );
    expect(acao.rows[0]).toMatchObject({
      acao: 'papel_de_parede_ler',
      imagem_id: null,
      estilo: null,
    });
  });

  it('o técnico fora da carteira não pede, e sem a permissão também não', async () => {
    const imagem = await guardar(gestor.usuario.id, a.id);
    expect(
      await erroDoBanco(pedir(tecnicoSemPermissao.usuario.id, maquinaA.id, imagem, 'preencher')),
    ).toMatch(/sem_permissao/);
    expect(await erroDoBanco(pedir(tecnicoA.usuario.id, maquinaB.id, imagem, 'preencher'))).toMatch(
      /sem_permissao/,
    );
  });
});

describe('a entrega ao agente', () => {
  it('o pedido que o agente recebe leva estilo, soma e tamanho da imagem', async () => {
    const imagem = await guardar(gestor.usuario.id, a.id);
    await pedir(gestor.usuario.id, maquinaA.id, imagem, 'ajustar');
    const r = (await agenteA.acoes()).json<{ acoes: Record<string, unknown>[] }>();
    expect(r.acoes[0]).toMatchObject({
      acao: 'papel_de_parede_aplicar',
      estilo: 'ajustar',
      imagemSha256: sha(IMAGEM),
      imagemTamanho: IMAGEM.length,
    });
    expect(r.acoes[0]).not.toHaveProperty('imagemId');
  });

  async function imagemDaAcao(token: string, impressao: string, acaoId: string) {
    const r = await owner.pool.query('select * from agente_acao_imagem($1, $2, $3::uuid)', [
      hashToken(token),
      impressao,
      acaoId,
    ]);
    return r.rows[0] as { estado: string; conteudo: Buffer | null; tipo: string | null };
  }

  it('só a máquina da ação, depois de entregue e enquanto aberta, recebe a imagem', async () => {
    const imagem = await guardar(gestor.usuario.id, a.id);
    const pedida = (await pedir(gestor.usuario.id, maquinaA.id, imagem, 'preencher')).rows[0]!.r;
    // Not handed to the agent yet: nothing.
    expect((await imagemDaAcao(agenteA.token!, agenteA.impressao, pedida)).estado).toBe(
      'nao_encontrado',
    );
    await agenteA.acoes();
    const ok = await imagemDaAcao(agenteA.token!, agenteA.impressao, pedida);
    expect(ok.estado).toBe('ok');
    expect(ok.tipo).toBe('image/jpeg');
    expect(sha(ok.conteudo!)).toBe(sha(IMAGEM));
    // Another machine (another customer's agent) asking for the same action: nothing.
    expect((await imagemDaAcao(agenteB.token!, agenteB.impressao, pedida)).estado).toBe(
      'nao_encontrado',
    );
    // A token nobody knows.
    expect((await imagemDaAcao('cba_' + 'A'.repeat(43), agenteA.impressao, pedida)).estado).toBe(
      'nao_autorizado',
    );
    // Once the action is closed the image is no longer served.
    await owner.pool.query(
      "update acoes_remotas set concluida_em = now(), resultado = 'concluida', codigo_resultado = 'trocado' where id = $1",
      [pedida],
    );
    expect((await imagemDaAcao(agenteA.token!, agenteA.impressao, pedida)).estado).toBe(
      'nao_encontrado',
    );
  });

  it('a ação de outro tipo nunca serve imagem', async () => {
    const lida = (await pedir(gestor.usuario.id, maquinaA.id, null, null, 'papel_de_parede_ler'))
      .rows[0]!.r;
    await agenteA.acoes();
    expect((await imagemDaAcao(agenteA.token!, agenteA.impressao, lida)).estado).toBe(
      'nao_encontrado',
    );
  });
});

describe('o resultado da leitura', () => {
  it('aceita a lista de textos na leitura do papel e recusa em outras ações', async () => {
    const lida = (await pedir(gestor.usuario.id, maquinaA.id, null, null, 'papel_de_parede_ler'))
      .rows[0]!.r;
    await agenteA.acoes();
    const r = await agenteA.resultadoDaAcao(lida, {
      resultado: 'concluida',
      codigo: 'lido',
      detalhes: ['Tipo: imagem', 'Arquivo: praia.jpg'],
    });
    expect(r.statusCode).toBe(200);
    const gravada = await owner.pool.query('select detalhes from acoes_remotas where id = $1', [
      lida,
    ]);
    expect(gravada.rows[0].detalhes).toEqual(['Tipo: imagem', 'Arquivo: praia.jpg']);

    const dns = (await pedir(gestor.usuario.id, maquinaA.id, null, null, 'rede_limpar_dns'))
      .rows[0]!.r;
    await agenteA.acoes();
    const recusado = await agenteA.resultadoDaAcao(dns, {
      resultado: 'concluida',
      codigo: 'ok',
      detalhes: ['x'],
    });
    expect(recusado.statusCode).toBeGreaterThanOrEqual(400);
  });
});
