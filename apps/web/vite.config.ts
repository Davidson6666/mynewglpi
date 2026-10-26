import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import {
  CABECALHOS_DE_SEGURANCA,
  gerarArquivoHeaders,
  gerarConfiguracaoCaddy,
  gerarConfiguracaoNginx,
} from './seguranca/cabecalhos';

/**
 * Fills in the service worker after the build (no package): the list of the static files of THIS
 * build and a version made from their contents, so a new build has a new version and the old
 * cache is removed when it activates. Only static files of dist/ can be listed (never an /api
 * path), and the worker itself is left out.
 */
function servicoDeCache(): Plugin {
  let saida = '';
  return {
    name: 'cybertec-service-worker',
    apply: 'build',
    configResolved(c) {
      saida = join(c.root, c.build.outDir);
    },
    closeBundle() {
      const arquivos: string[] = [];
      const varrer = (dir: string) => {
        for (const nome of readdirSync(dir)) {
          const caminho = join(dir, nome);
          if (statSync(caminho).isDirectory()) varrer(caminho);
          else arquivos.push(caminho);
        }
      };
      varrer(saida);
      const urls = arquivos
        .map((a) => '/' + relative(saida, a).split(sep).join('/'))
        .filter(
          (u) =>
            u !== '/sw.js' &&
            u !== '/index.html' &&
            u !== '/_headers' &&
            u !== '/cabecalhos.conf' &&
            u !== '/cabecalhos.caddy' &&
            !u.endsWith('.map'),
        )
        .sort();
      const hash = createHash('sha256');
      for (const u of ['/index.html', ...urls]) {
        hash.update(u);
        hash.update(readFileSync(join(saida, u)));
      }
      const caminhoSw = join(saida, 'sw.js');
      const fonte = readFileSync(caminhoSw, 'utf8');
      if (!fonte.includes("'__VERSAO__'") || !fonte.includes('__PRECACHE__')) {
        throw new Error('sw.js: placeholders not found');
      }
      writeFileSync(
        caminhoSw,
        fonte
          .replace("'__VERSAO__'", JSON.stringify(hash.digest('hex').slice(0, 12)))
          .replace('__PRECACHE__', JSON.stringify(urls)),
      );
    },
  };
}

/**
 * Writes the security headers of the front next to the build ( and an nginx snippet),
 * from the single source in seguranca/cabecalhos.ts. They are not static files of the app: the
 * service worker never lists them.
 */
function cabecalhosDeSeguranca(): Plugin {
  let saida = '';
  return {
    name: 'cybertec-security-headers',
    apply: 'build',
    configResolved(c) {
      saida = join(c.root, c.build.outDir);
    },
    closeBundle() {
      writeFileSync(join(saida, '_headers'), gerarArquivoHeaders());
      writeFileSync(join(saida, 'cabecalhos.conf'), gerarConfiguracaoNginx());
      writeFileSync(join(saida, 'cabecalhos.caddy'), gerarConfiguracaoCaddy());
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), servicoDeCache(), cabecalhosDeSeguranca()],
  build: {
    // Nothing is inlined as a data: URI (a small font would be), so the policy needs no data: exception for fonts.
    assetsInlineLimit: 0,
  },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    conditions: ['development'],
  },
  server: {
    port: 5173,
    strictPort: true,
    // Same origin for the browser: session cookies stay SameSite=Strict and first-party.
    proxy: { '/api': process.env.API_PROXY ?? 'http://127.0.0.1:3000' },
  },
  // The production build is served with the SAME security headers the host must send, so the
  // browser tests (e2e/cabecalhos.spec.ts, the pwa project) run under the real policy.
  preview: { headers: { ...CABECALHOS_DE_SEGURANCA } },
});
