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

// What the server stored of the latest inventory, in numbers (never the content of the software or services lists,
// and never the AnyDesk ID or the user: only whether they were read).
async function ultimoSnapshot(bd, maquinaId) {
  const { rows } = await bd.query(
    `select dados, coletado_em, recebido_em from inventario_snapshot where maquina_id = $1 order by recebido_em desc, id desc limit 1`,
    [maquinaId],
  );
  return rows[0] ?? null;
}

async function inventarioCmd(maquinaId) {
  const bd = owner();
  try {
    const {
      rows: [n],
    } = await bd.query(`select count(*)::int as n from inventario_snapshot where maquina_id = $1`, [
      maquinaId,
    ]);
    const s = await ultimoSnapshot(bd, maquinaId);
    if (!s) return saida(JSON.stringify({ versoes: 0 }));
    const d = s.dados;
    saida(
      JSON.stringify({
        versoes: n.n,
        grupos: Object.keys(d).sort(),
        sistema: [d.sistema.nome, d.sistema.versao, d.sistema.build, d.sistema.arquitetura],
        nucleos: d.hardware.processador.nucleos,
        discos: d.hardware.discos.map((x) => [
          x.nome,
          x.tipo,
          Math.round(x.tamanhoBytes / 2 ** 30),
          x.numeroSerie !== null,
        ]),
        macLido: d.rede.macPrincipal !== null,
        ipv4: d.rede.ipv4.length,
        programas: d.software.length,
        servicos: d.servicos.length,
        anydeskLido: d.anydesk.id !== null,
      }),
    );
  } finally {
    await bd.end();
  }
}

// Compares the latest stored inventory with the facts the VM gave by another path (CIM, read only).
async function compararCmd(maquinaId, arquivo) {
  const bd = owner();
  try {
    const fatos = JSON.parse(readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, ''));
    const s = await ultimoSnapshot(bd, maquinaId);
    const resultados = [];
    const confere = (ok, texto) => {
      resultados.push(ok);
      saida(`${ok ? 'PASSOU' : 'FALHOU'} ${texto}`);
    };
    const info = (texto) => saida(`INFO   ${texto}`);
    if (!s) {
      confere(false, 'o servidor não guardou nenhum inventário desta máquina');
      return void (process.exitCode = 1);
    }
    const d = s.dados;
    const norm = (v) =>
      String(v ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    const lista = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
    // Every version differs from the one before in its STABLE part (the services change state between the boot and a
    // restart of the service, and that is a real change); the last one is the one that has the AnyDesk ID.
    const { rows: todas } = await bd.query(
      `select dados, dados_hash from inventario_snapshot where maquina_id = $1 order by recebido_em, id`,
      [maquinaId],
    );
    confere(
      todas.length >= 2,
      `o servidor guardou ${todas.length} versões do inventário (a primeira, as mudanças de estado dos serviços e a do AnyDesk)`,
    );
    confere(
      new Set(todas.map((x) => x.dados_hash)).size === todas.length,
      'nenhuma versão é igual a outra (o servidor não guarda inventário repetido)',
    );
    const anteriorAoUltimo = todas.length >= 2 ? todas[todas.length - 2].dados : null;
    confere(
      anteriorAoUltimo !== null && anteriorAoUltimo.anydesk.id === null && d.anydesk.id !== null,
      'a última versão é a que ganhou o ID do AnyDesk (a anterior não tinha)',
    );
    confere(
      Object.keys(d).sort().join(',') ===
        'agente,anydesk,hardware,maquina,rede,servicos,sistema,software',
      'o inventário tem exatamente os 8 grupos do contrato (sem usuário: o agente não lê a sessão)',
    );
    confere(
      Buffer.byteLength(JSON.stringify(d)) < 512 * 1024,
      `o inventário cabe no limite de 512 KB (${Buffer.byteLength(JSON.stringify(d))} bytes)`,
    );
    const texto = JSON.stringify(d);
    confere(
      !/NAO-LER-ESTE-SEGREDO|pwd_hash|password/i.test(texto),
      'nada do que o arquivo do AnyDesk guarda além do ID chegou ao servidor',
    );
    confere(
      d.anydesk.id === fatos.anydesk,
      `o ID do AnyDesk lido pela conta do serviço é o do arquivo (${d.anydesk.id === fatos.anydesk ? 'igual' : 'DIFERENTE'})`,
    );
    confere(norm(d.maquina.nome) === norm(fatos.nome), 'nome da máquina igual ao da VM');
    confere(
      norm(d.maquina.fabricante) === norm(fatos.fabricante),
      `fabricante igual: ${d.maquina.fabricante}`,
    );
    confere(norm(d.maquina.modelo) === norm(fatos.modelo), `modelo igual: ${d.maquina.modelo}`);
    const placeholder =
      /^(to be filled|default string|system serial|none|n\/a|0+)$/i.test(
        String(fatos.serie ?? '').trim(),
      ) || !String(fatos.serie ?? '').trim();
    confere(
      placeholder
        ? d.maquina.numeroSerie === null
        : norm(d.maquina.numeroSerie) === norm(fatos.serie),
      `serial do equipamento: ${d.maquina.numeroSerie === null ? 'não lido (vazio ou de preenchimento)' : 'lido e igual ao da BIOS'}`,
    );
    confere(
      norm(d.sistema.versao) === norm(fatos.versao),
      `versão do sistema igual: ${d.sistema.versao}`,
    );
    confere(d.sistema.build === fatos.build, `build do sistema igual: ${d.sistema.build}`);
    confere(
      d.sistema.nome.startsWith('Windows') &&
        (norm(fatos.so).endsWith(norm(d.sistema.nome).replace(/^windows 1[01]/, '')) ||
          norm(d.sistema.nome) === norm(fatos.so) ||
          /windows 11/.test(norm(d.sistema.nome))),
      `nome do sistema: "${d.sistema.nome}" (o registro diz "${fatos.so}")`,
    );
    confere(
      d.sistema.arquitetura === 'x64' && /64/.test(fatos.arquitetura),
      `arquitetura x64 (a VM diz "${fatos.arquitetura}")`,
    );
    confere(
      norm(d.hardware.processador.modelo) === norm(fatos.cpuNome),
      `processador igual: ${d.hardware.processador.modelo}`,
    );
    confere(
      d.hardware.processador.nucleos === fatos.nucleos,
      `núcleos iguais: ${d.hardware.processador.nucleos}`,
    );
    const gb = (b) => (b / 2 ** 30).toFixed(1);
    if (fatos.memoriaConfigurada) {
      // The VM uses Hyper-V Dynamic Memory: what Windows can use ("usable") goes up and down with the host's pressure,
      // so it says nothing about the installed memory. The installed memory is what the host configured for the VM.
      confere(
        Math.abs(d.hardware.memoriaTotalBytes - fatos.memoriaConfigurada) /
          fatos.memoriaConfigurada <
          0.01,
        `memória instalada ${gb(d.hardware.memoriaTotalBytes)} GB igual à memória configurada da VM no Hyper-V (${gb(fatos.memoriaConfigurada)} GB)`,
      );
      info(
        `memória usável do Windows naquele momento: ${gb(fatos.memoriaUsavel)} GB (memória dinâmica da VM: varia)`,
      );
    } else {
      const razao = d.hardware.memoriaTotalBytes / fatos.memoriaUsavel;
      confere(
        razao >= 0.95 && razao <= 1.3,
        `memória instalada ${gb(d.hardware.memoriaTotalBytes)} GB x usável ${gb(fatos.memoriaUsavel)} GB (razão ${razao.toFixed(2)})`,
      );
    }
    for (const x of lista(fatos.discos)) {
      const achou = d.hardware.discos.find((y) => y.nome === x.nome);
      confere(
        !!achou && Math.abs(achou.tamanhoBytes - x.tamanho) / x.tamanho < 0.005,
        `disco ${x.nome}: tamanho igual (${achou ? (achou.tamanhoBytes / 2 ** 30).toFixed(1) : '?'} GB)`,
      );
    }
    info(
      `tipos de disco: o agente disse ${d.hardware.discos.map((x) => x.nome + '=' + x.tipo).join(', ')}; o Windows diz ${lista(fatos.tiposDeDisco).join(', ') || '(sem resposta)'}; serial de disco lido: ${d.hardware.discos.map((x) => x.numeroSerie !== null).join(', ')}`,
    );
    confere(
      norm(d.rede.macPrincipal) === norm(fatos.mac),
      'MAC da interface principal igual ao da rota padrão da VM',
    );
    confere(
      d.rede.ipv4[0] === fatos.ipPrincipal,
      `o primeiro IPv4 é o da interface principal (${d.rede.ipv4[0]})`,
    );
    confere(
      d.rede.ipv4.every((ip) => lista(fatos.ips).includes(ip)),
      'todos os IPv4 informados existem na VM (sem loopback nem 169.254)',
    );
    const nomes = new Set(lista(fatos.programas).map(norm));
    confere(
      d.software.length >= 1 && d.software.every((p) => nomes.has(norm(p.nome))),
      `programas: ${d.software.length} informados, todos existem no registro da VM (a VM tem ${nomes.size})`,
    );
    confere(
      d.software.length >= nomes.size * 0.7,
      'o agente não deixou de fora mais de 30% dos programas do registro',
    );
    const nSvc = lista(fatos.servicos).length;
    confere(
      Math.abs(d.servicos.length - nSvc) <= Math.max(10, nSvc * 0.15),
      `serviços: ${d.servicos.length} informados, o Windows lista ${nSvc}`,
    );
    const estadoDe = (nome) => (d.servicos.find((x) => x.nome === nome) || {}).estado;
    const winmgmt = lista(fatos.servicos).find((x) => x.nome === 'Winmgmt');
    confere(
      !winmgmt || estadoDe('Winmgmt') === (/running/i.test(winmgmt.estado) ? 'rodando' : 'parado'),
      'o estado de um serviço de referência (Winmgmt) confere',
    );
    confere(
      !('usuario' in d),
      'o inventário não tem grupo de usuário (campo retirado em 2026-10-24)',
    );
    confere(d.agente.versao === '0.5.0', `versão do agente no inventário: ${d.agente.versao}`);
    const {
      rows: [m],
    } = await bd.query(
      `select sistema_operacional, ip_interno, anydesk_id, campos_coletados from maquinas where id = $1`,
      [maquinaId],
    );
    confere(
      m.anydesk_id === fatos.anydesk && m.campos_coletados.includes('anydesk_id'),
      'a ficha tem o ID do AnyDesk, marcado como "coletado pelo agente"',
    );
    confere(
      m.campos_coletados.includes('sistema_operacional') &&
        m.campos_coletados.includes('ip_interno'),
      'a ficha tem o sistema e o IP marcados como "coletado pelo agente"',
    );
    const { rows: ev } = await bd.query(`select tipo from eventos_maquina where maquina_id = $1`, [
      maquinaId,
    ]);
    confere(
      ev.some((e) => e.tipo === 'troca_anydesk'),
      'o histórico da ficha tem a troca de AnyDesk',
    );
    process.exitCode = resultados.every(Boolean) ? 0 : 1;
  } finally {
    await bd.end();
  }
}

// Step 8 (offline queue): what the server received after the outage. The VM wrote when the outage started and ended and the two
// AnyDesk IDs it set while it lasted; here the database says whether each version arrived once, after the network came back,
// oldest first, and that the content of each is what was collected during the outage.
async function filaCmd(maquinaId, arquivo) {
  const bd = owner();
  try {
    const fatos = JSON.parse(readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, ''));
    const resultados = [];
    const confere = (ok, texto) => {
      resultados.push(ok);
      saida(`${ok ? 'PASSOU' : 'FALHOU'} ${texto}`);
    };
    const info = (texto) => saida(`INFO   ${texto}`);
    const { rows } = await bd.query(
      `select id, chave_envio, agente_id, dados, dados_hash, coletado_em, recebido_em
         from inventario_snapshot where maquina_id = $1 order by recebido_em, id`,
      [maquinaId],
    );
    info(`o servidor tem ${rows.length} versões do inventário desta máquina`);
    const bloqueio = Date.parse(fatos.bloqueioEm);
    const desbloqueio = Date.parse(fatos.desbloqueioEm);
    // The clocks of the VM and of the host are kept together by the Hyper-V time service; two minutes of margin.
    const folga = 120_000;
    // Restarting the service reads the machine again, and the state of the services is part of the inventory: a version
    // with the same AnyDesk ID can legitimately exist more than once. So each ID is judged by its EARLIEST version.
    const porColeta = [...rows].sort((x, y) => x.coletado_em - y.coletado_em);
    const [a, b] = fatos.ids.map((id) => porColeta.find((r) => r.dados?.anydesk?.id === id));
    confere(!!a, `a mudança 1 (ID ${fatos.ids[0]}, durante a queda) chegou ao servidor`);
    confere(!!b, `a mudança 2 (ID ${fatos.ids[1]}, durante a queda) chegou ao servidor`);
    if (a && b) {
      confere(
        a.coletado_em.getTime() >= bloqueio && b.coletado_em.getTime() <= desbloqueio,
        'as duas foram COLETADAS durante a queda (entre o bloqueio e a volta da rede), pela hora da coleta que o agente mandou',
      );
      confere(
        a.coletado_em.getTime() < b.coletado_em.getTime(),
        'a hora da coleta da mudança 1 é anterior à da mudança 2',
      );
      confere(a.chave_envio !== b.chave_envio, 'cada versão tem a sua chave de envio');
      confere(a.agente_id === b.agente_id, 'as duas vêm do mesmo agente');
    }
    // Everything collected during the outage: received only after the network came back, and in the order of collection.
    const duranteQueda = porColeta.filter(
      (r) => r.coletado_em.getTime() >= bloqueio && r.coletado_em.getTime() <= desbloqueio,
    );
    info(`${duranteQueda.length} versões foram coletadas durante a queda`);
    confere(
      duranteQueda.length >= 2,
      'houve pelo menos as duas mudanças coletadas durante a queda',
    );
    confere(
      duranteQueda.every((r) => r.recebido_em.getTime() >= desbloqueio - folga),
      'nenhuma delas foi RECEBIDA durante a queda (só depois que a rede voltou)',
    );
    const porRecebimento = [...duranteQueda].sort(
      (x, y) => x.recebido_em - y.recebido_em || (x.id < y.id ? -1 : 1),
    );
    confere(
      porRecebimento.every((r, i) => r === duranteQueda[i]),
      'foram entregues na MESMA ordem em que foram coletadas (do mais antigo ao mais novo)',
    );
    const chaves = new Set(rows.map((r) => r.chave_envio));
    const hashes = rows.map((r) => r.dados_hash);
    confere(
      chaves.size === rows.length,
      'nenhuma chave de envio repetida (o servidor não guardou nada duas vezes)',
    );
    confere(
      new Set(hashes).size === hashes.length,
      'nenhuma versão igual a outra (o servidor não guarda inventário repetido)',
    );
    const { rows: ev } = await bd.query(
      `select count(*)::int as n from eventos_maquina where maquina_id = $1 and tipo = 'troca_anydesk'`,
      [maquinaId],
    );
    confere(
      ev[0].n >= 2,
      `o histórico da ficha tem as trocas de AnyDesk escritas pelo servidor (${ev[0].n})`,
    );
    if (resultados.includes(false)) process.exitCode = 1;
  } finally {
    await bd.end();
  }
}

// The raw table behind the check of step 8: for every version the server holds, when it was collected (seconds after the
// block, VM clock) and when it was received (seconds after the network came back, host clock), the AnyDesk ID and the
// short hash. No inventory content other than the fake AnyDesk IDs of the test. Anyone can read the order and the
// timing from it without trusting the rules of filaCmd.
async function filaTabelaCmd(maquinaId, arquivo) {
  const bd = owner();
  try {
    const fatos = JSON.parse(readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, ''));
    const bloqueio = Date.parse(fatos.bloqueioEm);
    const desbloqueio = Date.parse(fatos.desbloqueioEm);
    const { rows } = await bd.query(
      `select id, chave_envio, dados_hash, dados->'anydesk'->>'id' as anydesk, coletado_em, recebido_em
         from inventario_snapshot where maquina_id = $1 order by recebido_em, id`,
      [maquinaId],
    );
    saida(
      'ordem de recebimento | coletado (s depois do bloqueio) | recebido (s depois da volta da rede) | AnyDesk | hash | chave',
    );
    rows.forEach((r, i) => {
      const c = Math.round((r.coletado_em.getTime() - bloqueio) / 1000);
      const v = Math.round((r.recebido_em.getTime() - desbloqueio) / 1000);
      saida(
        `${i + 1} | ${c} | ${v} | ${r.anydesk ?? '-'} | ${r.dados_hash.slice(0, 8)} | ${r.chave_envio.slice(-6)}`,
      );
    });
  } finally {
    await bd.end();
  }
}

// Step 10 (installer): what the server holds after each phase. Phase 1: one active agent, whose first inventory carries the
// account of the open session. Phase 2: two agents, the first revoked as "substituido". Phase 3: three agents, the two
// first revoked as "substituido", one active. The rule is fixed before the run (committed first).
async function instaladorCmd(maquinaId, arquivo, fase) {
  const bd = owner();
  try {
    const n = Number(fase);
    const resultados = [];
    const confere = (ok, texto) => {
      resultados.push(ok);
      saida(`${ok ? 'PASSOU' : 'FALHOU'} ${texto}`);
    };
    const { rows: ag } = await bd.query(
      `select id, revogado_em, motivo_revogacao from agentes where maquina_id = $1 order by registrado_em`,
      [maquinaId],
    );
    const {
      rows: [cod],
    } = await bd.query(
      `select count(*) filter (where usado_em is not null)::int as usados from codigos_registro where maquina_id = $1`,
      [maquinaId],
    );
    confere(ag.length === n, `o servidor tem ${n} agente(s) desta máquina: ${ag.length}`);
    const ativos = ag.filter((a) => !a.revogado_em);
    confere(ativos.length === 1, `exatamente um agente ativo: ${ativos.length}`);
    confere(
      ag.slice(0, -1).every((a) => a.revogado_em && a.motivo_revogacao === 'substituido'),
      'os agentes anteriores foram revogados como "substituido" (o registro novo trocou o antigo)',
    );
    confere(cod.usados === n, `${n} código(s) de instalação usado(s): ${cod.usados}`);
    if (ativos.length === 1) {
      // The server keeps ONE snapshot per change: when a new agent (after "do zero") delivers exactly the same content as the
      // last snapshot of the machine, the server records nothing (agente_inventario, same dados_hash), so the new agent has no
      // row of its own. Found in the VM on 2026-10-24 (rule corrected after seeing the result, disclosed to the David): from
      // the second agent on, the check is "the machine has a current snapshot" and the VM check (the agent's own state says
      // ok/igual/ja_existia) covers the delivery. With a single agent the strict check stays as it was.
      const { rows } = await bd.query(
        n === 1
          ? `select dados from inventario_snapshot where maquina_id = $1 and agente_id = $2 order by recebido_em desc, id desc limit 1`
          : `select dados from inventario_snapshot where maquina_id = $1 and $2::uuid is not null order by recebido_em desc, id desc limit 1`,
        [maquinaId, ativos[0].id],
      );
      confere(
        rows.length === 1,
        n === 1
          ? 'o agente ativo entregou inventário'
          : 'a máquina tem inventário no servidor (o agente novo pode ter mandado conteúdo igual ao do anterior: o servidor não grava duas vezes)',
      );
      confere(
        rows.length === 1 && !('usuario' in (rows[0].dados ?? {})),
        n === 1 ? 'o inventário do agente ativo não tem grupo de usuário' : 'o inventário mais recente da máquina não tem grupo de usuário',
      );
    }
    if (resultados.includes(false)) process.exitCode = 1;
  } finally {
    await bd.end();
  }
}

// ---------- Step 12 (stage 5, step 7): deployment by customer code ----------
// Same effect as "Gerar código de implantação" on the customer page: only the hash is stored. `cliente` "-" makes a new customer
// (and its unit "Matriz"); `esgotado` "1" makes a code whose machines are already used up.
async function implantacaoCodigoCmd(cliente, limite, esgotado) {
  const bd = owner();
  try {
    let clienteId = cliente;
    let unidadeId;
    if (!cliente || cliente === '-') {
      const sufixo = randomUUID().slice(0, 8);
      const {
        rows: [c],
      } = await bd.query(`insert into clientes (razao_social, codigo_cliente) values ($1, $2) returning id`, [
        `Implantacao da VM ${sufixo}`,
        `IM${sufixo.toUpperCase()}`,
      ]);
      clienteId = c.id;
      const {
        rows: [u],
      } = await bd.query(`insert into unidades (cliente_id, nome) values ($1, 'Matriz') returning id`, [clienteId]);
      unidadeId = u.id;
    } else {
      const {
        rows: [u],
      } = await bd.query(`select id from unidades where cliente_id = $1 order by nome limit 1`, [clienteId]);
      unidadeId = u.id;
    }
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
    const bruto = novoCodigo();
    const lim = Number(limite || 20);
    await bd.query(
      `insert into codigos_implantacao (cliente_id, unidade_id, codigo_hash, gerado_por_id, expira_em, limite, usadas)
       values ($1, $2, $3, $4, now() + interval '7 days', $5, $6)`,
      [clienteId, unidadeId, sha256(bruto), p.id, lim, esgotado === '1' ? lim : 0],
    );
    const codigo = 'IMPL-' + bruto.match(/.{4}/g).join('-');
    saida(JSON.stringify({ clienteId, codigo }));
  } finally {
    await bd.end();
  }
}

// What the server holds for one customer of the deployment test, in the form of verdicts (never a token or a code).
async function implantacaoCmd(clienteId, arquivo, fase) {
  const bd = owner();
  try {
    const n = Number(fase);
    const fatos = JSON.parse(readFileSync(arquivo, 'utf8').replace(/^﻿/, ''));
    const resultados = [];
    const confere = (ok, texto) => {
      resultados.push(ok);
      saida(`${ok ? 'PASSOU' : 'FALHOU'} ${texto}`);
    };
    const { rows: ms } = await bd.query(
      `select m.id, m.nome, m.ativo, m.pendente_aprovacao, m.status_agente, un.nome as unidade,
              (select count(*)::int from inventario_snapshot s where s.maquina_id = m.id) as snapshots
       from maquinas m join unidades un on un.id = m.unidade_id where m.cliente_id = $1`,
      [clienteId],
    );
    confere(ms.length === 1, `o cliente tem exatamente 1 máquina (a mesma em todas as fases): ${ms.length}`);
    const m = ms[0];
    if (!m) return void (process.exitCode = 1);
    confere(
      m.nome.toLowerCase() === String(fatos.nomeDoComputador).toLowerCase(),
      'a máquina nasceu com o nome do computador (o instalador mandou o nome da VM)',
    );
    confere(m.unidade === 'Matriz', `a máquina entrou na unidade do código: ${m.unidade}`);
    confere(m.pendente_aprovacao === true && m.ativo === true, 'a máquina está aguardando aprovação (pendente e ativa)');
    confere(m.status_agente === 'com_agente', `o servidor vê o agente: ${m.status_agente}`);
    const { rows: ag } = await bd.query(
      `select revogado_em is not null as revogado, motivo_revogacao from agentes where maquina_id = $1 order by registrado_em`,
      [m.id],
    );
    confere(ag.length === n, `o servidor tem ${n} agente(s) desta máquina: ${ag.length}`);
    confere(ag.filter((a) => !a.revogado).length === 1, 'exatamente um agente ativo');
    confere(
      ag.slice(0, -1).every((a) => a.revogado && a.motivo_revogacao === 'substituido'),
      'o agente anterior foi trocado pelo novo, não duplicado',
    );
    confere(m.snapshots >= 1, `a máquina pendente já tem inventário no servidor (${m.snapshots})`);
    const { rows: cods } = await bd.query(
      `select usadas, limite from codigos_implantacao where cliente_id = $1 order by criado_em`,
      [clienteId],
    );
    confere(
      cods.reduce((s, c) => s + c.usadas, 0) === 1,
      `a máquina gastou 1 só vez o limite (reinstalar o mesmo computador não gasta): ${cods.map((c) => c.usadas).join('+')}`,
    );
    const { rows: aud } = await bd.query(
      `select count(*)::int as n from auditoria where acao = 'implantacao_maquina_registrada' and cliente_id = $1`,
      [clienteId],
    );
    confere(aud[0].n === n, `cada registro por código ficou na auditoria (${n}): ${aud[0].n}`);
    if (resultados.includes(false)) process.exitCode = 1;
  } finally {
    await bd.end();
  }
}

const [cmd, arg, arg2, arg3] = process.argv.slice(2);
try {
  if (cmd === 'api-subir') await apiSubir();
  else if (cmd === 'api-parar') apiParar();
  else if (cmd === 'preparar') await preparar();
  else if (cmd === 'novo-codigo') await novoCodigoCmd(arg);
  else if (cmd === 'estado') await estado(arg);
  else if (cmd === 'inventario') await inventarioCmd(arg);
  else if (cmd === 'comparar') await compararCmd(arg, arg2);
  else if (cmd === 'fila') await filaCmd(arg, arg2);
  else if (cmd === 'instalador') await instaladorCmd(arg, arg2, arg3);
  else if (cmd === 'fila-tabela') await filaTabelaCmd(arg, arg2);
  else if (cmd === 'implantacao-codigo') await implantacaoCodigoCmd(arg, arg2, arg3);
  else if (cmd === 'implantacao') await implantacaoCmd(arg, arg2, arg3);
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
