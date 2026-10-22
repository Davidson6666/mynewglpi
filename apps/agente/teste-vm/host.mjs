// Host side of the VM test: the system the agent talks to (API on the TEST database, port 3300),
// a machine with an installation code, and the checks of what the server recorded. Never prints
// a password, a token, or a code anywhere except the one JSON line of `preparar` / `novo-codigo`,
// which the calling script keeps in a variable (never in a file or in the registry of commands).
//
//   node apps/agente/teste-vm/host.mjs api-subir
//   node apps/agente/teste-vm/host.mjs preparar            -> {"maquinaId":"...","codigo":"..."}
//   node apps/agente/teste-vm/host.mjs novo-codigo <maquinaId>
//   node apps/agente/teste-vm/host.mjs estado <maquinaId>  -> what the server knows about the machine
//   node apps/agente/teste-vm/host.mjs api-parar
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function saida(...partes) {
  process.stdout.write(partes.join(' ') + String.fromCharCode(10));
}

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '../../..');
process.loadEnvFile(path.join(raiz, '.env'));
const pg = createRequire(path.join(raiz, 'apps/api/package.json'))('pg');
const PORTA = 3300;
const API = `http://127.0.0.1:${PORTA}`;
const pastaPid = path.join(raiz, 'apps/agente/dist');
const arquivoPid = path.join(pastaPid, 'api-teste.pid');
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const novoCodigo = () =>
  Array.from({ length: 16 }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');
const sha256 = (v) => createHash('sha256').update(v).digest('hex');

async function apiSubir() {
  mkdirSync(pastaPid, { recursive: true });
  const api = spawn(
    'pnpm',
    ['--filter', '@glpi/api', 'exec', 'tsx', '--conditions=development', 'src/server.ts'],
    {
      cwd: raiz,
      shell: true,
      detached: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: process.env.TEST_DATABASE_URL,
        API_PORT: String(PORTA),
        APP_URL: 'http://localhost:5174',
        // The calls come through the TLS proxy: the API must see the machine's address.
        TRUST_PROXY: 'true',
        LIMITE_PUBLICO_POR_MIN: '1000',
        ANEXOS_ENVIO_ATIVO: 'false',
        ANEXOS_SCANNER: 'nenhum',
        S3_BUCKET: process.env.TEST_S3_BUCKET ?? '',
      },
    },
  );
  writeFileSync(arquivoPid, String(api.pid));
  api.unref();
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${API}/api/saude`)).ok) {
        saida(`API de teste no ar em ${API} (banco de testes)`);
        return;
      }
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('a API de teste não subiu em 120 s');
}

function apiParar() {
  if (!existsSync(arquivoPid)) return saida('API de teste: nada a parar');
  const pid = readFileSync(arquivoPid, 'utf8').trim();
  spawnSync('taskkill', ['/pid', pid, '/T', '/F'], { stdio: 'ignore' });
  unlinkSync(arquivoPid);
  saida('API de teste parada');
}

const owner = () => new pg.Pool({ connectionString: process.env.TEST_DATABASE_OWNER_URL });

async function preparar() {
  const bd = owner();
  try {
    const sufixo = randomUUID().slice(0, 8);
    const {
      rows: [c],
    } = await bd.query(
      `insert into clientes (razao_social, codigo_cliente) values ($1, $2) returning id`,
      [`Teste da VM ${sufixo}`, `VM${sufixo.toUpperCase()}`],
    );
    const {
      rows: [u],
    } = await bd.query(
      `insert into unidades (cliente_id, nome) values ($1, 'Matriz') returning id`,
      [c.id],
    );
    const {
      rows: [m],
    } = await bd.query(
      `insert into maquinas (cliente_id, unidade_id, nome) values ($1, $2, $3) returning id`,
      [c.id, u.id, `AGENTE-VM-${sufixo}`],
    );
    saida(JSON.stringify({ maquinaId: m.id, codigo: await gerarCodigo(bd, m.id) }));
  } finally {
    await bd.end();
  }
}

// Same effect as "Gerar código de instalação" on the machine record: only the hash is stored, valid for
// 24 hours, one open code per machine (the previous one is revoked).
async function gerarCodigo(bd, maquinaId) {
  const {
    rows: [m],
  } = await bd.query(`select cliente_id from maquinas where id = $1`, [maquinaId]);
  if (!m) throw new Error('máquina não encontrada');
  let {
    rows: [p],
  } = await bd.query(`select id from usuarios where email = 'vm-teste@teste.local'`);
  if (!p) {
    ({
      rows: [p],
    } = await bd.query(
      `insert into usuarios (nome, email, senha_hash, tipo, ativo) values ('Teste da VM', 'vm-teste@teste.local', 'x', 'equipe', true) returning id`,
    ));
  }
  await bd.query(
    `update codigos_registro set revogado_em = now() where maquina_id = $1 and usado_em is null and revogado_em is null`,
    [maquinaId],
  );
  const codigo = novoCodigo();
  await bd.query(
    `insert into codigos_registro (maquina_id, cliente_id, codigo_hash, gerado_por_id, expira_em)
     values ($1, $2, $3, $4, now() + interval '24 hours')`,
    [maquinaId, m.cliente_id, sha256(codigo), p.id],
  );
  return codigo;
}

async function novoCodigoCmd(maquinaId) {
  const bd = owner();
  try {
    saida(JSON.stringify({ codigo: await gerarCodigo(bd, maquinaId) }));
  } finally {
    await bd.end();
  }
}

async function estado(maquinaId) {
  const bd = owner();
  try {
    const {
      rows: [m],
    } = await bd.query(
      `select status_agente, extract(epoch from (now() - ultimo_contato_em))::int as segundos_desde_contato from maquinas where id = $1`,
      [maquinaId],
    );
    const { rows: ag } = await bd.query(
      `select versao, revogado_em is not null as revogado, motivo_revogacao from agentes where maquina_id = $1 order by registrado_em`,
      [maquinaId],
    );
    const { rows: ev } = await bd.query(
      `select tipo, dados_novos->>'motivo' as motivo from eventos_maquina where maquina_id = $1 order by ocorrido_em`,
      [maquinaId],
    );
    const {
      rows: [s],
    } = await bd.query(`select count(*)::int as n from inventario_snapshot where maquina_id = $1`, [
      maquinaId,
    ]);
    const {
      rows: [cod],
    } = await bd.query(
      `select count(*) filter (where usado_em is not null)::int as usados, count(*)::int as total from codigos_registro where maquina_id = $1`,
      [maquinaId],
    );
    saida(
      JSON.stringify({
        statusAgente: m.status_agente,
        segundosDesdeContato: m.segundos_desde_contato,
        online: m.status_agente === 'com_agente' && m.segundos_desde_contato <= 900,
        agentes: ag,
        eventos: ev.map((e) => (e.motivo ? `${e.tipo}(${e.motivo})` : e.tipo)),
        versoesDeInventario: s.n,
        codigos: cod,
      }),
    );
  } finally {
    await bd.end();
  }
}

const [cmd, arg] = process.argv.slice(2);
try {
  if (cmd === 'api-subir') await apiSubir();
  else if (cmd === 'api-parar') apiParar();
  else if (cmd === 'preparar') await preparar();
  else if (cmd === 'novo-codigo') await novoCodigoCmd(arg);
  else if (cmd === 'estado') await estado(arg);
  else {
    process.stderr.write(
      'uso: api-subir | api-parar | preparar | novo-codigo <id> | estado <id>\n',
    );
    process.exitCode = 2;
  }
} catch (e) {
  process.stderr.write('ERRO: ' + e.message + '\n');
  process.exitCode = 1;
}
