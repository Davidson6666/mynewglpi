// Stage 5, step 6: the host side of the self-update test in the virtual machine (apps/agente/teste-vm, step 11). A DEVELOPMENT
// tool: it connects to the TEST database as its owner and prepares what the server offers, including releases that are WRONG on
// purpose (signed by another key, a file that is not the one announced, a version that is older...) to see the agent and the
// updater refuse them. It never runs against another database.
//   tsx src/agente/vm-atualizacao.ts chaves <pasta-dos-programas>   makes (once) the test key pair and the signed releases
//   tsx src/agente/vm-atualizacao.ts publicar                        publishes the releases in the test database
//   tsx src/agente/vm-atualizacao.ts estavel <versao|nenhuma>        chooses the stable version (nenhuma = paused)
//   tsx src/agente/vm-atualizacao.ts estado                          what the server holds (JSON line, no secret)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { assinarArquivo, gerarParDeChaves, publicaDaPrivada, type Assinado } from './assinatura.js';
import { gravarVersao } from './publicacao.js';

const raiz = resolve(import.meta.dirname, '..', '..', '..', '..');
process.loadEnvFile(join(raiz, '.env'));
const pg = createRequire(join(raiz, 'apps/api/package.json'))('pg') as typeof import('pg');
const dist = join(raiz, 'apps', 'agente', 'dist');
const pastaChave = join(dist, 'chave-teste-atualizacao');
const arquivoPrivada = join(pastaChave, 'privada.pem');
const arquivoPublica = join(pastaChave, 'publica.b64');
const arquivoCenarios = join(pastaChave, 'cenarios.json');

function bancoDeTeste(): string {
  const url = process.env.TEST_DATABASE_OWNER_URL;
  if (!url || !/glpi_test/.test(url)) {
    throw new Error('TEST_DATABASE_OWNER_URL tem que apontar para o banco de testes (glpi_test): recusei.');
  }
  return url;
}

interface Cenario {
  versao: string;
  /** What this release is, to read the results. */
  tipo: 'boa' | 'antiga' | 'outra_chave' | 'arquivo_trocado' | 'tamanho_diferente' | 'manifesto_adulterado' | 'nao_inicia';
  arquivo: string;
}

function lerArquivo(nome: string, pasta: string): Buffer {
  return readFileSync(join(pasta, nome));
}

/**
 * The releases of the test. Files are in `pasta` (made by montar-kit.ps1): agente-0.6.0.exe is a real, working new version;
 * agente-0.4.0.exe is older; lixo.exe is not a program at all (signed correctly: it must be swapped in and then put back).
 */
function cenarios(pasta: string): { c: Cenario; assinado: Assinado; conteudo: Buffer }[] {
  const privada = readFileSync(arquivoPrivada, 'utf8');
  const outra = gerarParDeChaves();
  const boa = lerArquivo('agente-0.6.0.exe', pasta);
  const antiga = lerArquivo('agente-0.4.0.exe', pasta);
  const lixo = lerArquivo('lixo.exe', pasta);
  const lista: { c: Cenario; assinado: Assinado; conteudo: Buffer }[] = [];

  lista.push({ c: { versao: '0.6.0', tipo: 'boa', arquivo: 'agente-0.6.0.exe' }, assinado: assinarArquivo(boa, '0.6.0', privada), conteudo: boa });
  lista.push({ c: { versao: '0.4.0', tipo: 'antiga', arquivo: 'agente-0.4.0.exe' }, assinado: assinarArquivo(antiga, '0.4.0', privada), conteudo: antiga });
  lista.push({ c: { versao: '0.7.0', tipo: 'outra_chave', arquivo: 'agente-0.6.0.exe' }, assinado: assinarArquivo(boa, '0.7.0', outra.privadaPem), conteudo: boa });
  // The manifest is right for `boa`, but the file the server holds is another one with the SAME size.
  const trocado = Buffer.from(boa);
  trocado[trocado.length - 1] = trocado[trocado.length - 1]! ^ 0xff;
  lista.push({ c: { versao: '0.7.1', tipo: 'arquivo_trocado', arquivo: 'agente-0.6.0.exe' }, assinado: assinarArquivo(boa, '0.7.1', privada), conteudo: trocado });
  // The manifest announces another size than the file.
  lista.push({ c: { versao: '0.7.2', tipo: 'tamanho_diferente', arquivo: 'agente-0.6.0.exe' }, assinado: assinarArquivo(boa, '0.7.2', privada), conteudo: Buffer.concat([boa, Buffer.from('mais')]) });
  // Text changed after the signature (0.7.3 becomes 0.9.9 in the text the server offers).
  const orig = assinarArquivo(boa, '0.7.3', privada);
  lista.push({ c: { versao: '0.7.3', tipo: 'manifesto_adulterado', arquivo: 'agente-0.6.0.exe' }, assinado: { ...orig, manifesto: orig.manifesto.replace('0.7.3', '0.9.9') }, conteudo: boa });
  // Signed correctly, but it is not a program: the service will not start and the old one has to come back.
  lista.push({ c: { versao: '0.8.0', tipo: 'nao_inicia', arquivo: 'lixo.exe' }, assinado: assinarArquivo(lixo, '0.8.0', privada), conteudo: lixo });
  return lista;
}

async function comBanco<T>(f: (pool: import('pg').Pool) => Promise<T>): Promise<T> {
  const pool = new pg.Pool({ connectionString: bancoDeTeste(), max: 2 });
  try {
    return await f(pool);
  } finally {
    await pool.end();
  }
}

const [comando, arg] = process.argv.slice(2);

if (comando === 'chaves') {
  mkdirSync(pastaChave, { recursive: true });
  if (!existsSync(arquivoPrivada)) {
    const par = gerarParDeChaves();
    writeFileSync(arquivoPrivada, par.privadaPem, { mode: 0o600 });
    writeFileSync(arquivoPublica, par.publicaBase64);
  }
  console.log(publicaDaPrivada(readFileSync(arquivoPrivada, 'utf8')));
} else if (comando === 'publicar') {
  const pasta = resolve(arg ?? '');
  const lista = cenarios(pasta);
  await comBanco(async (pool) => {
    await pool.query('delete from agente_distribuicao');
    await pool.query('delete from agente_arquivos');
    await pool.query('delete from agente_versoes');
    for (const { c, assinado, conteudo } of lista) {
      // A tampered release is stored AS IS: the publishing tool would refuse it, and that is exactly what is being tested.
      const m = JSON.parse(c.tipo === 'manifesto_adulterado' ? assinado.manifesto.replace('0.9.9', c.versao) : assinado.manifesto);
      await gravarVersao(pool, { ...m, versao: c.versao }, assinado, conteudo, 'teste-vm@host');
    }
  });
  // What the VM needs to stage the same offers by hand (the signed text and the signature are public data).
  writeFileSync(
    arquivoCenarios,
    JSON.stringify(lista.map((x) => ({ ...x.c, manifesto: x.assinado.manifesto, assinatura: x.assinado.assinatura })), null, 2),
  );
  console.log(JSON.stringify(lista.map((x) => ({ ...x.c, sha256: createHash('sha256').update(x.conteudo).digest('hex') }))));
} else if (comando === 'estavel') {
  await comBanco(async (pool) => {
    if (arg === 'nenhuma') {
      await pool.query(`insert into agente_distribuicao (plataforma, versao_estavel_id, motivo) values ('windows-amd64', null, 'teste da VM')
        on conflict (plataforma) do update set versao_estavel_id = null, alterado_em = now(), motivo = 'teste da VM'`);
    } else {
      const { rows } = await pool.query<{ id: string }>(`select id from agente_versoes where versao = $1`, [arg]);
      if (!rows[0]) throw new Error(`a versão ${arg} não foi publicada`);
      await pool.query(`insert into agente_distribuicao (plataforma, versao_estavel_id, motivo) values ('windows-amd64', $1, 'teste da VM')
        on conflict (plataforma) do update set versao_estavel_id = $1, alterado_em = now(), motivo = 'teste da VM'`, [rows[0].id]);
    }
  });
  console.log('ok');
} else if (comando === 'estado') {
  await comBanco(async (pool) => {
    const ag = (await pool.query(`select versao, revogado_em is not null as revogado from agentes order by registrado_em`)).rows;
    const at = (await pool.query(`select versao_origem, versao_alvo, resultado, motivo from agente_atualizacoes order by ocorrida_em`)).rows;
    const ev = (await pool.query(`select tipo, dados_novos from eventos_maquina where tipo in ('atualizacao_agente', 'atualizacao_agente_recusada') order by ocorrido_em`)).rows;
    console.log(JSON.stringify({ agentes: ag, atualizacoes: at, eventos: ev }));
  });
} else {
  console.error('Use: chaves, publicar, estavel ou estado.');
  process.exit(2);
}
