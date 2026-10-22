// Go commands of the collection agent (apps/agente). pnpm does not know Go, so the root scripts call
// this file. The compiler is found by GO_BIN, or by `go` in the PATH. Always local toolchain (no
// download of another Go), static binary, read-only modules:
//   node scripts/agente.mjs verificar   gofmt + go vet + go mod verify + go test
//   node scripts/agente.mjs test | vet | build | vuln | integracao
// The pinned version and the official checksums are in docs/etapa-5.md (D8).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function saida(...partes) {
  process.stdout.write(partes.join(' ') + String.fromCharCode(10));
}

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modulo = path.join(raiz, 'apps', 'agente');
const go = process.env.GO_BIN || 'go';
const env = { ...process.env, GOTOOLCHAIN: 'local', CGO_ENABLED: '0', GOFLAGS: '-mod=readonly' };

function rodar(programa, args, opcoes = {}) {
  const r = spawnSync(programa, args, {
    cwd: modulo,
    env: { ...env, ...opcoes.env },
    stdio: opcoes.capturar ? 'pipe' : 'inherit',
    encoding: 'utf8',
  });
  if (r.error) {
    console.error(
      `Não consegui executar ${programa}: ${r.error.message}. Defina GO_BIN com o caminho do go.exe (veja o README).`,
    );
    process.exit(1);
  }
  return r;
}
function exigir(r, o_que) {
  if (r.status !== 0) {
    console.error(`FALHOU: ${o_que}`);
    process.exit(r.status || 1);
  }
}

const comandos = {
  test: () => exigir(rodar(go, ['test', './...', '-count=1']), 'go test'),
  vet: () => exigir(rodar(go, ['vet', './...']), 'go vet'),
  fmt: () => {
    // gofmt -l lists files that are not formatted; empty output = formatted.
    const l = rodar(
      path.join(path.dirname(go), 'gofmt' + (process.platform === 'win32' ? '.exe' : '')),
      ['-l', '.'],
      { capturar: true },
    );
    if (l.stdout.trim()) {
      console.error('Arquivos Go fora do formato (rode gofmt -w):\n' + l.stdout);
      process.exit(1);
    }
  },
  // Development tool, pinned and kept OUTSIDE the module (see docs/etapa-5.md, D8): STATICCHECK_BIN.
  staticcheck: () => {
    const bin = process.env.STATICCHECK_BIN;
    if (!bin) {
      console.error('Defina STATICCHECK_BIN com o caminho do staticcheck.exe (veja o README).');
      process.exit(1);
    }
    exigir(rodar(bin, ['./...']), 'staticcheck');
  },
  verify: () => exigir(rodar(go, ['mod', 'verify']), 'go mod verify'),
  build: () => {
    const destino = path.join(modulo, 'dist');
    mkdirSync(destino, { recursive: true });
    const exe = path.join(destino, 'agente.exe');
    exigir(
      rodar(
        go,
        ['build', '-trimpath', '-buildvcs=false', '-ldflags', '-s -w', '-o', exe, './cmd/agente'],
        { env: { GOOS: 'windows', GOARCH: 'amd64' } },
      ),
      'go build',
    );
    const soma = createHash('sha256').update(readFileSync(exe)).digest('hex');
    saida(`agente.exe SHA-256 ${soma}`);
  },
  vuln: () => {
    const bin = process.env.GOVULNCHECK_BIN || 'govulncheck';
    exigir(rodar(bin, ['./...']), 'govulncheck');
  },
  integracao: () =>
    exigir(
      spawnSync('node', [path.join(modulo, 'teste-integracao', 'integracao.mjs')], {
        cwd: raiz,
        env,
        stdio: 'inherit',
      }),
      'integração com a API real',
    ),
};
comandos.verificar = () => {
  comandos.fmt();
  comandos.vet();
  comandos.verify();
  if (process.env.STATICCHECK_BIN) comandos.staticcheck();
  comandos.test();
};

const cmd = process.argv[2];
if (!comandos[cmd]) {
  console.error(
    'Uso: node scripts/agente.mjs verificar | test | vet | fmt | verify | staticcheck | build | vuln | integracao',
  );
  process.exit(2);
}
comandos[cmd]();
