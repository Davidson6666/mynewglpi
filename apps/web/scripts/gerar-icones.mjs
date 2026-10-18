// Generates the PWA icons from public/logo-cybertec.png (step 12).
//   node apps/web/scripts/gerar-icones.mjs     (from the repo root)
// Uses the `sharp` that apps/api already depends on: it is resolved from there, so no dependency
// is added to any package.json. The output is committed under apps/web/public/icons/.
//
// - icon-192.png and icon-512.png ("any"): the logo centred on a white square, with padding.
// - icon-maskable-512.png ("maskable"): the system may crop the square to a circle or a squircle,
//   so the logo stays inside the central 80% (the "safe zone"); here it is 60% wide.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../api/package.json', import.meta.url));
const sharp = require('sharp');

const ORIGEM = fileURLToPath(new URL('../public/logo-cybertec.png', import.meta.url));
const PASTA = fileURLToPath(new URL('../public/icons/', import.meta.url));
const FUNDO = { r: 255, g: 255, b: 255, alpha: 1 };

/** Logo box inside the square: fraction of the side the logo may take (width-limited). */
const ICONES = [
  { arquivo: 'icon-192.png', lado: 192, fracao: 0.7 },
  { arquivo: 'icon-512.png', lado: 512, fracao: 0.7 },
  { arquivo: 'icon-maskable-512.png', lado: 512, fracao: 0.6 },
];

mkdirSync(PASTA, { recursive: true });

const logo = sharp(ORIGEM);

for (const { arquivo, lado, fracao } of ICONES) {
  const caixa = Math.round(lado * fracao);
  const logoRedimensionado = await logo
    .clone()
    .resize({ width: caixa, height: Math.round(caixa * 0.5), fit: 'inside' })
    .png()
    .toBuffer();
  await sharp({
    create: { width: lado, height: lado, channels: 4, background: FUNDO },
  })
    .composite([{ input: logoRedimensionado, gravity: 'centre' }])
    .png()
    .toFile(`${PASTA}${arquivo}`);
  process.stdout.write(`ok ${arquivo} ${lado}x${lado}\n`);
}
