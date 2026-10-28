#!/usr/bin/env node
// Builds the icon of the desktop shortcut "Abrir chamado Cybertec" (apps/agente/internal/atalho/cybertec.ico) from the logo of the web
// app. The whole logo is unreadable at 32 pixels, so only the red "C" of the brand is used, on a white square with a margin.
//
//   node scripts/gerar-icone-atalho.mjs [recorte] [pasta para prévias]
//
// An .ico file is a small header plus one image per size. The 256 pixel one is a PNG (what Windows Vista and later expect there); the
// smaller ones are the classic uncompressed bitmap (BMP) that every program reads, which a PNG at those sizes is not. `sharp` is the one
// the API already uses (apps/api), so nothing new is installed.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const requireDaApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const sharp = requireDaApi('sharp');

const LOGO = fileURLToPath(new URL('../apps/web/public/logo-cybertec.png', import.meta.url));
const DESTINO = fileURLToPath(
  new URL('../apps/agente/internal/atalho/cybertec.ico', import.meta.url),
);
const TAMANHOS = [16, 24, 32, 48, 64, 256];

// Rectangle of the logo that holds the red arc with the "C" (pixels of the 660 x 210 file): left, top, width, height.
const [esq, topo, larg, alt] = (process.argv[2] ?? '0,0,118,168').split(',').map(Number);
const previas = process.argv[3];

/** The same image as an uncompressed 32-bit bitmap in the layout of an icon: header, pixels from the bottom row up (BGRA), then an empty AND mask. */
async function bmp(tamanho, png) {
  const { data } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const cab = Buffer.alloc(40);
  cab.writeUInt32LE(40, 0); // header size
  cab.writeInt32LE(tamanho, 4); // width
  cab.writeInt32LE(tamanho * 2, 8); // height counts the AND mask too
  cab.writeUInt16LE(1, 12); // planes
  cab.writeUInt16LE(32, 14); // bits per pixel
  cab.writeUInt32LE(0, 16); // no compression
  const pixels = Buffer.alloc(tamanho * tamanho * 4);
  for (let y = 0; y < tamanho; y++) {
    for (let x = 0; x < tamanho; x++) {
      const de = ((tamanho - 1 - y) * tamanho + x) * 4;
      const para = (y * tamanho + x) * 4;
      pixels[para] = data[de + 2]; // B
      pixels[para + 1] = data[de + 1]; // G
      pixels[para + 2] = data[de]; // R
      pixels[para + 3] = data[de + 3]; // A
    }
  }
  const linhaMascara = Math.ceil(tamanho / 32) * 4;
  return Buffer.concat([cab, pixels, Buffer.alloc(linhaMascara * tamanho)]);
}

async function png(tamanho) {
  const margem = Math.round(tamanho * 0.06);
  const miolo = tamanho - 2 * margem;
  const marca = await sharp(LOGO)
    .extract({ left: esq, top: topo, width: larg, height: alt })
    .resize(miolo, miolo, { fit: 'contain', background: '#ffffff' })
    .png()
    .toBuffer();
  return sharp({ create: { width: tamanho, height: tamanho, channels: 4, background: '#ffffff' } })
    .composite([{ input: marca, left: margem, top: margem }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

const imagens = [];
for (const t of TAMANHOS) {
  const quadro = await png(t);
  imagens.push({ t, dados: t === 256 ? quadro : await bmp(t, quadro), previa: quadro });
}

// ICONDIR (6 bytes) + one ICONDIRENTRY (16 bytes) per image, then the PNG files one after the other.
const cabecalho = Buffer.alloc(6 + 16 * imagens.length);
cabecalho.writeUInt16LE(0, 0); // reserved
cabecalho.writeUInt16LE(1, 2); // type 1 = icon
cabecalho.writeUInt16LE(imagens.length, 4);
let deslocamento = cabecalho.length;
imagens.forEach(({ t, dados }, i) => {
  const e = 6 + 16 * i;
  cabecalho.writeUInt8(t === 256 ? 0 : t, e); // width (0 = 256)
  cabecalho.writeUInt8(t === 256 ? 0 : t, e + 1); // height
  cabecalho.writeUInt8(0, e + 2); // palette
  cabecalho.writeUInt8(0, e + 3); // reserved
  cabecalho.writeUInt16LE(1, e + 4); // planes
  cabecalho.writeUInt16LE(32, e + 6); // bits per pixel
  cabecalho.writeUInt32LE(dados.length, e + 8);
  cabecalho.writeUInt32LE(deslocamento, e + 12);
  deslocamento += dados.length;
});
const ico = Buffer.concat([cabecalho, ...imagens.map((i) => i.dados)]);
if (previas) mkdirSync(previas, { recursive: true });
writeFileSync(previas ? `${previas}/cybertec.ico` : DESTINO, ico);
if (previas) {
  for (const { t, previa } of imagens) writeFileSync(`${previas}/icone-${t}.png`, previa);
}
process.stdout.write(`${imagens.length} tamanhos, ${ico.length} bytes\n`);
