// Criterion 26 of stage 4 (docs/etapa-4.md): no versioned file, log or error answer holds data of a
// real customer, only the fictitious ones. The files are checked against a short allowlist of
// the made-up values the tests use (a new real-looking e-mail, CPF or CNPJ makes this fail and
// asks for a review); logs and error answers are checked by making things fail on purpose.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { comoUsuario } from '../src/db/cliente.js';
import {
  app as conexaoApp,
  criarChamado,
  criarCliente,
  encerrarConexoes,
  limparBanco,
} from './helpers/db.js';
import { criarAppTeste, get, post, usuarioLogado, type AppTeste } from './helpers/app.js';

const RAIZ = join(__dirname, '..', '..', '..');

/** The made-up values of the tests and documents. Anything else is reviewed by a person. */
const DOMINIOS_DE_EMAIL = new Set([
  'teste.local',
  'e2e.local',
  'x.com',
  'empresa.com.br', // README and seed usage text: "voce@empresa.com.br"
  'anonimizado.invalid',
  // Placeholders of the hosting manual and the production example (docs/hospedagem.md, deploy/): not real addresses.
  'exemplo.com.br',
  'chamados.exemplo.com.br',
  'suaempresa.com.br',
]);
const CPFS_FICTICIOS = new Set(['123.456.789-09', '123.456.789-00']);
const CNPJS_FICTICIOS = new Set([
  '11.222.333/0001-81',
  '11.222.333/0001-82',
  '11222333000181',
  '11222333000182', // the same made-up CNPJ with a wrong check digit (a validation test)
  '00.000.000/0000-00', // the mask shown as a placeholder in the forms
  '01.234.567/0001-95',
  '01234567000195',
  // The store's OWN CNPJ, printed in the header of the customer sheet PDF exactly as on the paper form (not a customer's).
  '62.331.041/0001-18',
]);

function arquivosVersionados(): string[] {
  const lista = execSync('git ls-files', { cwd: RAIZ, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
  return lista.filter((f) => !/\.(png|jpg|jpeg|ico|woff2?)$/i.test(f) && f !== 'pnpm-lock.yaml');
}

describe('versioned files hold only made-up personal data', () => {
  const arquivos = arquivosVersionados();
  const conteudo = new Map(arquivos.map((f) => [f, readFileSync(join(RAIZ, f), 'utf8')]));

  it('there are files to look at, and no env, log, key or database file is versioned', () => {
    expect(arquivos.length).toBeGreaterThan(200);
    expect(
      arquivos.filter(
        (f) => /(^|\/)\.env(\.|$)/.test(f) && f !== '.env.example' && !/\.example$/.test(f),
      ),
    ).toEqual([]);
    expect(arquivos.filter((f) => /\.(log|sqlite|db|pem|key|p12|pfx)$/i.test(f))).toEqual([]);
  });

  it('every e-mail address uses a made-up domain', () => {
    const achados: string[] = [];
    for (const [f, texto] of conteudo) {
      // The last label must be letters: an IP (user@127.0.0.1) or a version (pnpm@12.14.0) is not an address.
      for (const m of texto.matchAll(
        /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})(?![A-Za-z0-9.-])/g,
      )) {
        const dominio = m[1]!.toLowerCase();
        if (!DOMINIOS_DE_EMAIL.has(dominio)) achados.push(`${f}: ${m[0]}`);
      }
    }
    expect(achados).toEqual([]);
  });

  it('every CPF and CNPJ is one of the made-up numbers', () => {
    const achados: string[] = [];
    for (const [f, texto] of conteudo) {
      if (f.startsWith('apps/api/drizzle/meta/')) continue; // migration snapshots: no data
      for (const m of texto.matchAll(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g)) {
        if (!CPFS_FICTICIOS.has(m[0])) achados.push(`${f}: CPF ${m[0]}`);
      }
      for (const m of texto.matchAll(
        /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b|\b(?<![\d.-])\d{14}(?![\d.-])/g,
      )) {
        // Only a 14-digit run that looks like a CNPJ (not a timestamp, id or hash).
        if (
          /^\d{14}$/.test(m[0]) &&
          !/cnpj/i.test(texto.slice(Math.max(0, m.index! - 40), m.index!))
        )
          continue;
        if (!CNPJS_FICTICIOS.has(m[0])) achados.push(`${f}: CNPJ ${m[0]}`);
      }
    }
    expect(achados).toEqual([]);
  });

  it('no token or key of a real service (Telegram bot, AWS, private key blocks)', () => {
    const achados: string[] = [];
    for (const [f, texto] of conteudo) {
      if (/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/.test(texto)) achados.push(`${f}: Telegram token`);
      if (/\bAKIA[0-9A-Z]{16}\b/.test(texto)) achados.push(`${f}: AWS key`);
      if (/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(texto))
        achados.push(`${f}: private key`);
    }
    expect(achados).toEqual([]);
  });

  it('.env.example has no value for any secret', () => {
    const texto = conteudo.get('.env.example')!;
    for (const nome of [
      'TELEGRAM_BOT_TOKEN',
      'S3_SECRET_ACCESS_KEY',
      'ANEXOS_LINK_SECRET',
      'MFA_ENCRYPTION_KEY',
      'CHALLENGE_SECRET',
    ]) {
      const linha = texto.split('\n').find((l) => l.startsWith(`${nome}=`));
      if (linha)
        expect(linha.slice(nome.length + 1).trim(), nome).toMatch(/^$|^<.*>$|^troque|^change/i);
    }
  });
});

describe('logs and error answers never carry customer data', () => {
  let t: AppTeste;
  beforeAll(async () => {
    t = await criarAppTeste();
    // Two routes that fail on purpose (the app is not started yet, so routes can still be added).
    t.app.get('/api/__falha-comum', { config: { acesso: { tipo: 'publico' } } }, async () => {
      throw new Error('SEGREDO-DO-CLIENTE-NA-MENSAGEM joao@teste.local');
    });
    t.app.get('/api/__falha-do-banco', { config: { acesso: { tipo: 'publico' } } }, async () =>
      comoUsuario(conexaoApp.db, null, (tx) =>
        tx.execute(sql`select ${'SEGREDO-NO-PARAMETRO-DO-BANCO'}::int`),
      ),
    );
  });
  afterAll(async () => {
    await t.app.close();
    await encerrarConexoes();
  });
  beforeEach(limparBanco);

  it('an unexpected error answers with a plain message and no detail, and the database error is logged by code only', async () => {
    const comum = await get(t.app, '/api/__falha-comum');
    expect(comum.statusCode).toBe(500);
    expect(comum.json()).toEqual({
      mensagem: 'Algo deu errado do nosso lado. Tente de novo em instantes.',
    });
    const banco = await get(t.app, '/api/__falha-do-banco');
    expect(banco.statusCode).toBe(500);
    expect(banco.json()).toEqual({
      mensagem: 'Algo deu errado do nosso lado. Tente de novo em instantes.',
    });
    for (const r of [comum, banco]) {
      expect(r.body).not.toMatch(
        /SEGREDO|select|\bat \w+.*\(|node_modules|stack|constraint|invalid input/i,
      );
    }
    const logs = t.logs.join('');
    // The database error is logged by code; its message (which holds the parameter) is not.
    expect(logs).toContain('database error');
    expect(logs).not.toContain('SEGREDO-NO-PARAMETRO-DO-BANCO');
  });

  it('a whole day of customer activity (login, ticket, comment, denied access, validation errors, wrong password) leaves no customer data in the logs', async () => {
    const a = await criarCliente('Hospital Confidencial A');
    const b = await criarCliente('Advocacia Confidencial B');
    const dono = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const donoB = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [b.id],
      unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
    });
    const alheio = await criarChamado(b, {
      solicitanteId: donoB.usuario.id,
      titulo: 'TITULO-SECRETO-DO-OUTRO-CLIENTE',
      descricao: 'DESCRICAO-SECRETA-DO-OUTRO-CLIENTE',
    });
    const respostas = [
      await post(
        t.app,
        '/api/portal/chamados',
        {
          urgencia: 'alta',
          titulo: 'TITULO-SECRETO-DESTE-CLIENTE',
          descricao: 'DESCRICAO-SECRETA-DESTE-CLIENTE com pelo menos dez letras.',
        },
        dono.cookies,
      ),
      // Denied access to another customer's ticket, validation errors, a wrong password.
      await get(t.app, `/api/portal/chamados/${alheio.id}`, dono.cookies),
      await post(
        t.app,
        '/api/portal/chamados',
        { urgencia: 'xx', titulo: '', descricao: 'curta', campoDesconhecido: 1 },
        dono.cookies,
      ),
      await post(t.app, '/api/auth/login', {
        email: dono.usuario.email,
        senha: 'SENHA-ERRADA-SECRETA-123',
      }),
      await get(t.app, '/api/portal/chamados/nao-e-um-uuid', dono.cookies),
    ];
    const proprio = respostas[0]!.json().id as string;
    await post(
      t.app,
      `/api/portal/chamados/${proprio}/comentarios`,
      { texto: 'COMENTARIO-SECRETO-DESTE-CLIENTE' },
      dono.cookies,
    );

    const logs = t.logs.join('');
    for (const proibido of [
      'TITULO-SECRETO',
      'DESCRICAO-SECRETA',
      'COMENTARIO-SECRETO',
      'SENHA-ERRADA-SECRETA',
      'SENHA-DE-TESTE',
      dono.usuario.email,
      donoB.usuario.email,
      'Hospital Confidencial',
      'Advocacia Confidencial',
    ]) {
      expect(logs, proibido).not.toContain(proibido);
    }
    // The error answers of the denied and invalid requests hold none of it either.
    for (const r of respostas.slice(1)) {
      expect(r.body).not.toMatch(/SECRET|Confidencial|@teste\.local|stack|select |constraint/i);
    }
  });
});
