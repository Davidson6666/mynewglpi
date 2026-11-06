// End-to-end check of the LEGACY agent's client (Windows 7 / Server 2008 R2, inventory only) against the REAL API on the TEST database:
//   AGENTE_MODULO=agente-legado GO_BIN=<go1.20> node scripts/agente.mjs integracao
// It starts the API on port 3300, seeds two machines and two installation codes (hash only in the
// database), runs the Go integration test, and checks what the server recorded. Nothing real is
// touched: test database, test accounts, no message sent anywhere.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function saida(...partes) {
  process.stdout.write(partes.join(' ') + String.fromCharCode(10));
}

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '../../..');
process.loadEnvFile(path.join(raiz, '.env'));
const requerApi = createRequire(path.join(raiz, 'apps/api/package.json'));
const pg = requerApi('pg');

const PORTA = 3300;
const API = `http://127.0.0.1:${PORTA}`;
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const novoCodigo = () =>
  Array.from({ length: 16 }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');
const sha256 = (v) => createHash('sha256').update(v).digest('hex');

const goBin = process.env.GO_BIN || 'go';
const resultados = [];
const confere = (ok, texto) => {
  resultados.push({ ok, texto });
  saida(`${ok ? 'OK    ' : 'FALHOU'} ${texto}`);
};

const api = spawn(
  'pnpm',
  ['--filter', '@glpi/api', 'exec', 'tsx', '--conditions=development', 'src/server.ts'],
  {
    cwd: raiz,
    shell: true,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      API_PORT: String(PORTA),
      APP_URL: 'http://localhost:5174',
      TRUST_PROXY: 'true',
      LIMITE_PUBLICO_POR_MIN: '1000',
      ANEXOS_ENVIO_ATIVO: 'false',
      ANEXOS_SCANNER: 'nenhum',
      S3_BUCKET: process.env.TEST_S3_BUCKET ?? '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
let logApi = '';
api.stdout.on('data', (d) => (logApi += d));
api.stderr.on('data', (d) => (logApi += d));

async function esperarApi() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${API}/api/saude`);
      if (r.ok) return;
    } catch {
      // The API is not up yet: try again in a second.
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('a API não subiu em 120 s:\n' + logApi.slice(-2000));
}

const owner = new pg.Pool({ connectionString: process.env.TEST_DATABASE_OWNER_URL });
let codigo;
try {
  await esperarApi();
  const sufixo = randomUUID().slice(0, 8);
  const {
    rows: [cliente],
  } = await owner.query(
    `insert into clientes (razao_social, codigo_cliente) values ($1, $2) returning id`,
    [`Integração agente ${sufixo}`, `AGT${sufixo.toUpperCase()}`.slice(0, 20)],
  );
  const {
    rows: [unidade],
  } = await owner.query(
    `insert into unidades (cliente_id, nome) values ($1, 'Matriz') returning id`,
    [cliente.id],
  );
  const {
    rows: [pessoa],
  } = await owner.query(
    `insert into usuarios (nome, email, senha_hash, tipo, ativo) values ('Teste', $1, 'x', 'equipe', true) returning id`,
    [`integracao-${sufixo}@teste.local`],
  );
  const maquinas = [];
  const codigos = [];
  for (const nome of ['AGT-CLONE', 'AGT-ONLINE', 'AGT-INVENTARIO']) {
    const {
      rows: [m],
    } = await owner.query(
      `insert into maquinas (cliente_id, unidade_id, nome) values ($1, $2, $3) returning id`,
      [cliente.id, unidade.id, `${nome}-${sufixo}`],
    );
    const cod = novoCodigo();
    await owner.query(
      `insert into codigos_registro (maquina_id, cliente_id, codigo_hash, gerado_por_id, expira_em)
       values ($1, $2, $3, $4, now() + interval '24 hours')`,
      [m.id, cliente.id, sha256(cod), pessoa.id],
    );
    maquinas.push(m.id);
    codigos.push(cod);
  }

  const go = spawnSync(
    goBin,
    ['test', './internal/servidor', '-run', 'ComAAPIReal', '-count=1', '-v'],
    {
      cwd: path.join(raiz, 'apps/agente-legado'),
      encoding: 'utf8',
      env: {
        ...process.env,
        GOTOOLCHAIN: 'local',
        CGO_ENABLED: '0',
        AGENTE_API_URL: API,
        AGENTE_CODIGO: codigos[0],
        AGENTE_CODIGO2: codigos[1],
        AGENTE_CODIGO3: codigos[2],
      },
    },
  );
  saida(go.stdout.trim().split('\n').slice(-10).join('\n'));
  if (go.stderr) saida(go.stderr.trim());
  confere(
    go.status === 0 && /--- PASS: TestIntegracaoComAAPIReal/.test(go.stdout),
    'o teste de Go contra a API real passou',
  );
  confere(
    /--- PASS: TestIntegracaoInventarioComAAPIReal/.test(go.stdout),
    'o inventário real desta máquina (coletor de verdade) foi aceito pelo esquema estrito do servidor',
  );

  // What the server recorded.
  const eventos = async (m) =>
    (
      await owner.query(
        `select tipo, dados_novos, autor_id from eventos_maquina where maquina_id = $1 order by ocorrido_em`,
        [m],
      )
    ).rows;
  const e1 = await eventos(maquinas[0]);
  confere(
    e1.some((e) => e.tipo === 'instalacao_agente' && e.autor_id === null),
    'máquina 1: evento instalacao_agente, sem autor',
  );
  confere(
    e1.some((e) => e.tipo === 'revogacao_agente' && e.dados_novos?.motivo === 'clone'),
    'máquina 1: evento revogacao_agente com motivo clone',
  );
  const {
    rows: [ag1],
  } = await owner.query(`select revogado_em, motivo_revogacao from agentes where maquina_id = $1`, [
    maquinas[0],
  ]);
  confere(
    ag1?.motivo_revogacao === 'clone' && ag1.revogado_em !== null,
    'máquina 1: agente revogado por cópia',
  );
  const {
    rows: [m1],
  } = await owner.query(`select status_agente from maquinas where id = $1`, [maquinas[0]]);
  confere(m1.status_agente === 'sem_agente', 'máquina 1: voltou a "sem agente"');
  const { rows: usos } = await owner.query(
    `select usado_em from codigos_registro where maquina_id = $1`,
    [maquinas[0]],
  );
  confere(
    usos.length === 1 && usos[0].usado_em !== null,
    'máquina 1: o código ficou marcado como usado (uma vez)',
  );
  const { rows: aud } = await owner.query(`select acao from auditoria where cliente_id = $1`, [
    cliente.id,
  ]);
  confere(
    aud.some((a) => a.acao === 'agente_registrado') &&
      aud.some((a) => a.acao === 'agente_clone_detectado'),
    'auditoria: agente_registrado e agente_clone_detectado',
  );

  const {
    rows: [m2],
  } = await owner.query(
    `select status_agente, ultimo_contato_em > now() - interval '2 minutes' as recente from maquinas where id = $1`,
    [maquinas[1]],
  );
  confere(
    m2.status_agente === 'com_agente' && m2.recente === true,
    'máquina 2: com agente e último contato de menos de 2 minutos (Online)',
  );
  const {
    rows: [ag2],
  } = await owner.query(
    `select token_hash, versao from agentes where maquina_id = $1 and revogado_em is null`,
    [maquinas[1]],
  );
  confere(
    /^[0-9a-f]{64}$/.test(ag2?.token_hash ?? '') && ag2.versao === '0.2.0',
    'máquina 2: só o hash do token no banco, versão 0.2.0',
  );
  const {
    rows: [snap],
  } = await owner.query(
    `select count(*)::int as n from inventario_snapshot where maquina_id = $1`,
    [maquinas[1]],
  );
  confere(snap.n === 0, 'máquina 2: o batimento não criou nenhuma versão de inventário');
  const {
    rows: [codigoUsado],
  } = await owner.query(
    `select count(*)::int as n from codigos_registro where maquina_id = $1 and usado_em is not null`,
    [maquinas[1]],
  );
  confere(codigoUsado.n === 1, 'máquina 2: código usado uma vez');

  // Machine 3: the real inventory of this machine, sent by the real collector. Values are never printed.
  const {
    rows: [m3],
  } = await owner.query(
    `select sistema_operacional, ip_interno, usuario_atual, campos_coletados from maquinas where id = $1`,
    [maquinas[2]],
  );
  const { rows: snaps } = await owner.query(
    `select dados, dados_hash from inventario_snapshot where maquina_id = $1 order by recebido_em`,
    [maquinas[2]],
  );
  confere(
    snaps.length === 2,
    'máquina 3: 2 versões de inventário (a inicial e a da mudança real; repetição, espaço livre e tempo ativo não contam)',
  );
  confere(
    snaps.length > 0 && snaps[0].dados.software.length > 0 && snaps[0].dados.servicos.length > 0,
    'máquina 3: a versão guardada tem programas e serviços',
  );
  const chavesDoSnapshot = snaps.length > 0 ? Object.keys(snaps[0].dados).sort().join(',') : '';
  confere(
    chavesDoSnapshot === 'agente,anydesk,hardware,maquina,rede,servicos,sistema,software',
    // 8 groups: since 2026-10-24 the agent does not read who is logged in (docs/etapa-5.md), so there is no "usuario" group, and the
    // legacy agent never sends the "saude" group (it only does inventory).
    'máquina 3: o snapshot tem exatamente os 8 grupos do contrato (sem saúde: o agente legado só faz inventário)',
  );
  confere(
    typeof m3?.sistema_operacional === 'string' &&
      m3.sistema_operacional.startsWith('Windows') &&
      m3.campos_coletados.includes('sistema_operacional'),
    'máquina 3: sistema operacional preenchido e marcado como "coletado pelo agente"',
  );
  const { rows: ev3 } = await owner.query(
    `select tipo, autor_id from eventos_maquina where maquina_id = $1`,
    [maquinas[2]],
  );
  confere(
    ev3.some((e) => e.tipo === 'troca_sistema' && e.autor_id === null),
    'máquina 3: evento troca_sistema escrito pelo sistema (sem autor)',
  );
  const { rows: aud3 } = await owner.query(`select acao from auditoria where cliente_id = $1`, [
    cliente.id,
  ]);
  confere(
    !JSON.stringify(aud3).includes('Windows'),
    'auditoria: nenhum valor de inventário foi para a auditoria',
  );
  // The legacy agent says its platform when it enrolls: the server keeps it, and never takes it for the regular one.
  const { rows: plataformas } = await owner.query(
    `select m.nome, a.plataforma from agentes a join maquinas m on m.id = a.maquina_id where m.cliente_id = $1 and a.revogado_em is null`,
    [cliente.id],
  );
  confere(
    plataformas.length >= 1 && plataformas.every((p) => /^windows-legado-(amd64|386)$/.test(p.plataforma)),
    'os agentes ativos gravaram a plataforma do agente legado (windows-legado-amd64 ou windows-legado-386), nunca a comum',
  );
  const { rows: legadas } = await owner.query(
    `select count(*)::int as n from agentes where cliente_id = $1 and plataforma = 'windows-amd64'`,
    [cliente.id],
  );
  confere(legadas[0].n === 0, 'nenhum agente do teste virou plataforma comum (windows-amd64)');
  codigo = resultados.every((r) => r.ok) ? 0 : 1;
} catch (e) {
  console.error('ERRO:', e.message);
  codigo = 2;
} finally {
  await owner.end();
  spawnSync('taskkill', ['/pid', String(api.pid), '/T', '/F'], { stdio: 'ignore' });
}
saida(codigo === 0 ? '\nTUDO CONFERIU' : '\nHÁ FALHAS');
process.exit(codigo);
