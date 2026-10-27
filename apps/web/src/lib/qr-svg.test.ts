import { describe, expect, it } from 'vitest';
import { desenharQr } from './qr-svg';

const URL_DA_MAQUINA = 'https://glpi-web-oy72.onrender.com/m/AbCdEfGhIjKlMnOpQrStUv';

/** Reads the dark modules back from the path, as a grid of booleans (quiet zone included). */
function grade(texto: string) {
  const { lado, caminho } = desenharQr(texto);
  const g = Array.from({ length: lado }, () => Array<boolean>(lado).fill(false));
  for (const m of caminho.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) g[Number(m[2])]![Number(m[1])] = true;
  return { lado, g, caminho };
}

describe('desenharQr', () => {
  it('desenha os três quadrados de canto de um QR code, com a margem de silêncio em branco', () => {
    const { lado, g } = grade(URL_DA_MAQUINA);
    // Quiet zone: the 4 outer rows and columns have no dark module.
    for (let i = 0; i < lado; i++) {
      for (const k of [0, 1, 2, 3, lado - 1, lado - 2, lado - 3, lado - 4]) {
        expect(g[k]![i], `linha ${k}`).toBe(false);
        expect(g[i]![k], `coluna ${k}`).toBe(false);
      }
    }
    // Finder pattern 7x7: solid ring, white ring, 3x3 core. Top-left, top-right, bottom-left.
    const achado = (x: number, y: number) => {
      for (let dy = 0; dy < 7; dy++) {
        for (let dx = 0; dx < 7; dx++) {
          const borda = dx === 0 || dx === 6 || dy === 0 || dy === 6;
          const miolo = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
          expect(g[y + dy]![x + dx], `${x},${y} +${dx},${dy}`).toBe(borda || miolo);
        }
      }
    };
    achado(4, 4);
    achado(lado - 4 - 7, 4);
    achado(4, lado - 4 - 7);
  });

  it('é determinístico e muda quando o texto muda', () => {
    expect(desenharQr(URL_DA_MAQUINA)).toEqual(desenharQr(URL_DA_MAQUINA));
    expect(desenharQr(URL_DA_MAQUINA).caminho).not.toBe(
      desenharQr(URL_DA_MAQUINA.replace('AbCd', 'ZzZz')).caminho,
    );
  });

  it('o caminho só tem comandos de quadrado (nada que o texto possa injetar)', () => {
    expect(desenharQr('<script>alert(1)</script>').caminho).toMatch(/^(M\d+ \d+h1v1h-1z)+$/);
  });
});
