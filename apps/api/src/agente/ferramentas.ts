// Stage 5, step 6: the three tools of a release, run by the David on his own computer (docs/etapa-5.md, D7):
//   pnpm agente:chaves   --saida <arquivo.pem>                           makes a pair of Ed25519 keys
//   pnpm agente:assinar  --arquivo <agente.exe> --versao 0.6.0 --chave <arquivo.pem> --saida <pasta> [--plataforma windows-legado-386]
//     (--plataforma: windows-amd64 by default; windows-legado-amd64 and windows-legado-386 for the legacy agent)
//   pnpm agente:publicar --arquivo <agente.exe> --manifesto <m.json> --assinatura <m.sig>
// The private key is only read by "assinar", from a path the David gives; it is never put in the repository, in the database
// or in the environment. "publicar" connects as the database OWNER (DATABASE_OWNER_URL), checks the signature against the
// public keys of AGENTE_CHAVES_PUBLICAS and the file against the manifest, and stores the version. It does NOT make it the
// stable version: that is a separate, audited decision of an administrator, in the system.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import pg from 'pg';
import { gravarVersao } from './publicacao.js';
import {
  assinarArquivo,
  gerarParDeChaves,
  plataformaDeArgumento,
  publicaDaPrivada,
  verificarPublicacao,
} from './assinatura.js';

function argumento(nome: string): string | undefined {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function exigido(nome: string): string {
  const v = argumento(nome);
  if (!v) {
    console.error(`Falta --${nome}.`);
    process.exit(2);
  }
  return v;
}

/** The repository root, found from this file (apps/api/src/agente). */
const RAIZ_DO_REPOSITORIO = resolve(import.meta.dirname, '..', '..', '..', '..');
function dentroDoRepositorio(caminho: string): boolean {
  const c = resolve(caminho);
  return c === RAIZ_DO_REPOSITORIO || c.startsWith(RAIZ_DO_REPOSITORIO + sep);
}

async function chaves(): Promise<void> {
  const saida = resolve(exigido('saida'));
  if (dentroDoRepositorio(saida)) {
    console.error(
      'A chave privada não pode ficar dentro do repositório. Escolha uma pasta fora dele.',
    );
    process.exit(2);
  }
  if (existsSync(saida)) {
    console.error('Esse arquivo já existe: não vou sobrescrever uma chave.');
    process.exit(2);
  }
  const par = gerarParDeChaves();
  mkdirSync(dirname(saida), { recursive: true });
  writeFileSync(saida, par.privadaPem, { mode: 0o600 });
  console.log(
    `Chave privada gravada em ${saida} (guarde uma cópia em lugar seguro; sem ela não há como assinar).`,
  );
  console.log(
    `Chave pública (vai dentro do agente e em AGENTE_CHAVES_PUBLICAS): ${par.publicaBase64}`,
  );
}

async function assinar(): Promise<void> {
  const arquivo = readFileSync(resolve(exigido('arquivo')));
  const pem = readFileSync(resolve(exigido('chave')), 'utf8');
  const saida = resolve(exigido('saida'));
  let plataforma;
  try {
    plataforma = plataformaDeArgumento(argumento('plataforma'));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(2);
  }
  const { manifesto, assinatura } = assinarArquivo(
    arquivo,
    exigido('versao'),
    pem,
    new Date(),
    plataforma,
  );
  mkdirSync(saida, { recursive: true });
  writeFileSync(join(saida, 'manifesto.json'), manifesto);
  writeFileSync(join(saida, 'manifesto.sig'), assinatura);
  console.log(
    `Manifesto e assinatura gravados em ${saida}. Chave pública usada: ${publicaDaPrivada(pem)}`,
  );
}

async function publicar(): Promise<void> {
  const conteudo = readFileSync(resolve(exigido('arquivo')));
  const entrada = {
    manifesto: readFileSync(resolve(exigido('manifesto')), 'utf8'),
    assinatura: readFileSync(resolve(exigido('assinatura')), 'utf8').trim(),
  };
  const publicas = (process.env.AGENTE_CHAVES_PUBLICAS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (publicas.length === 0) {
    console.error('Defina AGENTE_CHAVES_PUBLICAS (as chaves públicas, separadas por vírgula).');
    process.exit(2);
  }
  const r = verificarPublicacao(entrada, conteudo, publicas);
  if (!r.ok) {
    console.error(`Recusado: ${r.motivo}. Nada foi gravado.`);
    process.exit(1);
  }
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) {
    console.error('Defina DATABASE_OWNER_URL.');
    process.exit(2);
  }
  const m = r.manifesto;
  const bd = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await gravarVersao(bd, m, entrada, conteudo, `${userInfo().username}@${hostname()}`);
    console.log(
      `Versão ${m.versao} (${m.plataforma}) publicada. Ela ainda NÃO é a estável: um administrador escolhe isso no sistema.`,
    );
  } catch (e) {
    console.error(`Não foi possível gravar: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  } finally {
    await bd.end();
  }
}

const comando = process.argv[2];
if (comando === 'chaves') await chaves();
else if (comando === 'assinar') await assinar();
else if (comando === 'publicar') await publicar();
else {
  console.error('Use: chaves, assinar ou publicar.');
  process.exit(2);
}
