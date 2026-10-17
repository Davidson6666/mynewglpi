// Fixtures for the attachment tests (fictitious data only).
import sharp from 'sharp';
import { verificarAnexosPendentes } from '../../src/anexos/verificacao.js';
import { scannerFalso } from '../../src/anexos/scanner.js';
import type { AppTeste } from './app.js';
import { usuarioLogado } from './app.js';
import { armazenamentoTeste } from './armazenamento.js';
import { criarChamado, criarCliente, sistema } from './db.js';

export const MODELO = 'Celular Ficticio X';

/** A small image with EXIF: device model and GPS position (fictitious). */
export async function fotoComGps(formato: 'jpeg' | 'png' | 'webp' = 'jpeg'): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 48, channels: 3, background: '#2a6' } })
    .withExif({
      IFD0: { Make: 'Fabricante Ficticio', Model: MODELO, DateTime: '2026:10:01 08:30:00' },
      IFD3: {
        GPSLatitudeRef: 'S',
        GPSLatitude: '24/1 2/1 30/1',
        GPSLongitudeRef: 'W',
        GPSLongitude: '52/1 22/1 40/1',
      },
    })
    .toFormat(formato)
    .toBuffer();
}

/** Runs the verification job once, with the fake scanner, on the test storage. */
export function rodarVerificacao() {
  return verificarAnexosPendentes({
    db: sistema.db,
    armazenamento: armazenamentoTeste(),
    scanner: scannerFalso,
  });
}

/** Customer A with a user who opened a ticket, plus a technician with A in the portfolio. */
export async function cenarioAnexos(t: AppTeste) {
  const c = await criarCliente('Hospital A');
  const naUnidade = [{ clienteId: c.id, unidadeId: c.unidadeId }];
  const dono = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [c.id],
    unidades: naUnidade,
  });
  const ch = await criarChamado(c, { solicitanteId: dono.usuario.id });
  const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [c.id] });
  return { c, naUnidade, dono, ch, tec };
}
