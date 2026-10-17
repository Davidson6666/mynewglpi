// Attachment pipeline (docs/etapa-4.md): type by content (criterion 7), size (8), metadata
// removal verified on the STORED file (6), random storage key (12), fake scanner (9, 10).
// Storage tests run against the SeaweedFS from docker-compose (approved 2026-10-17).
import { MB } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { verificarPdf } from '../src/anexos/pdf.js';
import { nomeExibicao, prepararAnexo } from '../src/anexos/preparar.js';
import { EICAR, scannerFalso } from '../src/anexos/scanner.js';
import { detectarTipo } from '../src/anexos/tipo.js';
import { verificarAnexosPendentes } from '../src/anexos/verificacao.js';
import { carregarConfig } from '../src/config.js';
import { chamadoAnexos } from '../src/db/schema.js';
import { armazenamentoTeste } from './helpers/armazenamento.js';
import {
  comoApp,
  criarChamado,
  criarCliente,
  criarUsuario,
  encerrarConexoes,
  limparBanco,
  sistema,
} from './helpers/db.js';
import { BASE, montarPdf, objStm } from './helpers/pdf.js';

afterAll(encerrarConexoes);

const MODELO = 'Celular Ficticio X';

/** A small JPEG with EXIF: device model and GPS position (fictitious). */
async function fotoComGps(formato: 'jpeg' | 'png' | 'webp' = 'jpeg'): Promise<Buffer> {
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

describe('type by content (criterion 7)', () => {
  it('detects the four accepted formats', async () => {
    expect(detectarTipo(await fotoComGps('jpeg'))).toBe('image/jpeg');
    expect(detectarTipo(await fotoComGps('png'))).toBe('image/png');
    expect(detectarTipo(await fotoComGps('webp'))).toBe('image/webp');
    expect(detectarTipo(montarPdf(BASE))).toBe('application/pdf');
  });

  it('refuses a file with an image name but other content', async () => {
    const falso = Buffer.from('MZ\x90\x00 executavel disfarcado', 'latin1');
    expect(await prepararAnexo(falso, 'foto.jpg')).toEqual({
      ok: false,
      motivo: 'tipo_nao_permitido',
    });
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    expect((await prepararAnexo(html, 'nota.pdf')).ok).toBe(false);
  });

  it('refuses a truncated image that only has the right header', async () => {
    const cabecalho = (await fotoComGps('png')).subarray(0, 40);
    expect(await prepararAnexo(cabecalho, 'x.png')).toEqual({
      ok: false,
      motivo: 'imagem_invalida',
    });
  });
});

describe('size (criterion 8, per file)', () => {
  it('refuses more than 10 MB and empty files', async () => {
    const grande = Buffer.concat([montarPdf(BASE), Buffer.alloc(10 * MB)]);
    expect(await prepararAnexo(grande, 'a.pdf')).toEqual({
      ok: false,
      motivo: 'anexo_grande_demais',
    });
    expect(await prepararAnexo(Buffer.alloc(0), 'a.pdf')).toEqual({
      ok: false,
      motivo: 'anexo_vazio',
    });
  });
});

describe('image metadata (criterion 6)', () => {
  it('the fixture really has GPS and device model', async () => {
    const meta = await sharp(await fotoComGps()).metadata();
    expect(meta.exif?.includes(MODELO)).toBe(true);
    // GPS IFD pointer tag (0x8825) is present in the original EXIF.
    expect(
      meta.exif?.includes(Buffer.from([0x88, 0x25])) ||
        meta.exif?.includes(Buffer.from([0x25, 0x88])),
    ).toBe(true);
  });

  for (const formato of ['jpeg', 'png', 'webp'] as const) {
    it(`removes EXIF, GPS and device data (${formato})`, async () => {
      const r = await prepararAnexo(await fotoComGps(formato), `foto.${formato}`);
      if (!r.ok) throw new Error(r.motivo);
      const meta = await sharp(r.conteudo).metadata();
      expect(meta.exif).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.iptc).toBeUndefined();
      expect(r.conteudo.includes(MODELO)).toBe(false);
      expect(r.conteudo.includes('Fabricante Ficticio')).toBe(false);
    });
  }

  it('keeps the photo upright (orientation applied before removal)', async () => {
    const deitada = await sharp({
      create: { width: 60, height: 20, channels: 3, background: '#fff' },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const r = await prepararAnexo(deitada, 'foto.jpg');
    if (!r.ok) throw new Error(r.motivo);
    const meta = await sharp(r.conteudo).metadata();
    expect([meta.width, meta.height]).toEqual([20, 60]);
    expect(meta.orientation).toBeUndefined();
  });
});

describe('PDF structure (approved refusal list)', () => {
  const comInfo = () =>
    montarPdf(
      [
        ...BASE,
        '<< /Author (Joao Autor Ficticio) /Producer <46616B65> /Creator (Editor Ficticio) /CreationDate (D:20261001083000) >>',
        {
          dict: '/Type /Metadata /Subtype /XML',
          stream: '<x:xmpmeta><dc:creator>Joao Autor Ficticio</dc:creator></x:xmpmeta>',
        },
      ],
      '/Info 4 0 R',
    );

  it('accepts a simple PDF and removes Info and XMP metadata in place', () => {
    const original = comInfo();
    const r = verificarPdf(original);
    if (!r.ok) throw new Error(r.motivo);
    expect(r.pdf.length).toBe(original.length);
    const texto = r.pdf.toString('latin1');
    expect(texto).not.toContain('Joao Autor');
    expect(texto).not.toContain('Editor Ficticio');
    expect(texto).not.toContain('46616B65');
    expect(texto).not.toContain('D:2026');
    // Structure untouched: same cross-reference table.
    expect(texto.slice(texto.indexOf('xref'))).toBe(
      original.toString('latin1').slice(original.toString('latin1').indexOf('xref')),
    );
  });

  it('accepts an OpenAction that only opens a page', () => {
    const pdf = montarPdf([
      '<< /Type /Catalog /Pages 2 0 R /OpenAction [3 0 R /Fit] >>',
      ...BASE.slice(1),
    ]);
    expect(verificarPdf(pdf).ok).toBe(true);
  });

  const casos: [string, Buffer, string][] = [
    [
      'JavaScript',
      montarPdf([
        '<< /Type /Catalog /Pages 2 0 R /OpenAction 4 0 R >>',
        ...BASE.slice(1),
        '<< /S /JavaScript /JS (app.alert(1)) >>',
      ]),
      'pdf_javascript',
    ],
    [
      'JavaScript with an escaped name',
      montarPdf([...BASE, '<< /S /Java#53cript /J#53 (x) >>']),
      'pdf_javascript',
    ],
    [
      'JavaScript hidden in a compressed object stream',
      montarPdf([...BASE, objStm(['<< /S /JavaScript /JS (x) >>'])]),
      'pdf_javascript',
    ],
    [
      'password protection',
      montarPdf(
        [...BASE, '<< /Filter /Standard /V 2 /R 3 /O <00> /U <00> /P -4 >>'],
        '/Encrypt 4 0 R',
      ),
      'pdf_criptografado',
    ],
    [
      'automatic action on a page',
      montarPdf([
        ...BASE.slice(0, 2),
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /AA << /O 4 0 R >> >>',
        '<< /S /URI /URI (https://exemplo.invalid) >>',
      ]),
      'pdf_acao_automatica',
    ],
    [
      'launching a program',
      montarPdf([...BASE, '<< /S /Launch /F (cmd.exe) >>']),
      'pdf_acao_automatica',
    ],
    [
      'embedded file',
      montarPdf([
        '<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles 4 0 R >> >>',
        ...BASE.slice(1),
        '<< /Names [(a.exe) 5 0 R] >>',
        { dict: '/Type /EmbeddedFile', stream: 'MZ' },
      ]),
      'pdf_arquivo_embutido',
    ],
    [
      'form',
      montarPdf(['<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [] >> >>', ...BASE.slice(1)]),
      'pdf_formulario',
    ],
    [
      'object stream that cannot be read',
      montarPdf([...BASE, objStm(['<< /Foo 1 >>'], 'LZWDecode')]),
      'pdf_nao_inspecionavel',
    ],
    [
      'corrupt compressed object stream',
      montarPdf([
        ...BASE,
        { dict: '/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode', stream: 'nao e zlib' },
      ]),
      'pdf_nao_inspecionavel',
    ],
    [
      'compressed XMP metadata',
      montarPdf([
        ...BASE,
        { dict: '/Type /Metadata /Subtype /XML /Filter /FlateDecode', stream: 'x' },
      ]),
      'pdf_metadados',
    ],
    [
      'Info dictionary inside an object stream',
      montarPdf([...BASE, objStm(['<< /Author (Joao) >>'])], '/Info 100 0 R'),
      'pdf_metadados',
    ],
  ];
  for (const [nome, pdf, motivo] of casos) {
    it(`refuses: ${nome}`, () => {
      expect(verificarPdf(pdf)).toEqual({ ok: false, motivo });
    });
  }

  it('binary page content never causes a false refusal', () => {
    // Random bytes that contain "/JS" inside an image stream are data, not a dictionary.
    const ruido = Buffer.concat([Buffer.from('xx/JS yy/AcroForm '), Buffer.alloc(2000, 7)]);
    const pdf = montarPdf([
      ...BASE,
      { dict: '/Type /XObject /Subtype /Image /Filter /DCTDecode', stream: ruido },
    ]);
    expect(verificarPdf(pdf).ok).toBe(true);
  });
});

describe('display name', () => {
  it('keeps only the last path segment, without control characters', () => {
    expect(nomeExibicao('C:\\Users\\joao\\Desktop\\nota\u0000.pdf')).toBe('nota.pdf');
    expect(nomeExibicao('../../etc/passwd')).toBe('passwd');
    expect(nomeExibicao('')).toBe('arquivo');
    expect(nomeExibicao('a'.repeat(400))).toHaveLength(255);
  });
});

describe('configuration (upload off until a real scanner exists)', () => {
  const base = { ...process.env, NODE_ENV: 'development' };
  it('is off by default', () => {
    const c = carregarConfig({ ...base, ANEXOS_ENVIO_ATIVO: undefined, ANEXOS_SCANNER: undefined });
    expect(c.ANEXOS_ENVIO_ATIVO).toBe('false');
  });
  it('refuses to turn upload on without a scanner', () => {
    expect(() =>
      carregarConfig({ ...base, ANEXOS_ENVIO_ATIVO: 'true', ANEXOS_SCANNER: 'nenhum' }),
    ).toThrow(/ANEXOS_SCANNER/);
  });
  it('refuses the fake scanner in production', () => {
    expect(() =>
      carregarConfig({ ...base, NODE_ENV: 'production', ANEXOS_SCANNER: 'falso' }),
    ).toThrow(/ANEXOS_SCANNER/);
  });
});

describe('storage on SeaweedFS and verification job (criteria 6, 9, 10, 12)', () => {
  const armazenamento = armazenamentoTeste();
  beforeEach(limparBanco);

  async function enviar(conteudo: Buffer, nome: string) {
    const c = await criarCliente();
    const u = await criarUsuario({
      perfis: ['cliente'],
      clientes: [c.id],
      unidades: [{ clienteId: c.id, unidadeId: c.unidadeId }],
    });
    const ch = await criarChamado(c, { solicitanteId: u.id });
    const r = await prepararAnexo(conteudo, nome);
    if (!r.ok) throw new Error(r.motivo);
    const [a] = await comoApp(u.id, (tx) =>
      tx
        .insert(chamadoAnexos)
        .values({
          chamadoId: ch.id,
          clienteId: c.id,
          enviadoPorId: u.id,
          nomeOriginal: r.nome,
          tipoMime: r.tipo,
          tamanho: r.conteudo.length,
          metadadosRemovidosEm: new Date(),
        })
        .returning(),
    );
    await armazenamento.gravar(a!.arquivoStorageKey, r.conteudo, r.tipo);
    return a!;
  }

  it('the stored file has no GPS or device data (read back from storage)', async () => {
    const a = await enviar(await fotoComGps(), 'Viagem Joao 2026.jpg');
    const guardado = await armazenamento.ler(a.arquivoStorageKey);
    const meta = await sharp(guardado).metadata();
    expect(meta.exif).toBeUndefined();
    expect(guardado.includes(MODELO)).toBe(false);
  });

  it('the storage key is a random UUID, never the original name', async () => {
    const a = await enviar(await fotoComGps(), 'Viagem Joao 2026.jpg');
    expect(a.arquivoStorageKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.arquivoStorageKey).not.toContain('Viagem');
    expect(a.nomeOriginal).toBe('Viagem Joao 2026.jpg');
  });

  it('approves a clean file and blocks the EICAR test file, once', async () => {
    const limpo = await enviar(montarPdf(BASE), 'nota.pdf');
    const infectado = await enviar(
      // Raw bytes in a PDF comment (comments are not escaped).
      montarPdf([...BASE, `<< /Foo 1 >>\n%${EICAR}`]),
      'virus.pdf',
    );
    const r = await verificarAnexosPendentes({
      db: sistema.db,
      armazenamento,
      scanner: scannerFalso,
    });
    expect(r).toEqual({ aprovados: 1, bloqueados: 1, falhas: 0 });
    const linhas = await sistema.db.select().from(chamadoAnexos);
    const porId = new Map(linhas.map((l) => [l.id, l]));
    expect(porId.get(limpo.id)?.statusVerificacao).toBe('aprovado');
    expect(porId.get(infectado.id)).toMatchObject({
      statusVerificacao: 'bloqueado',
      motivoBloqueio: 'Eicar-Test-Signature',
    });
    // A second pass changes nothing.
    expect(
      await verificarAnexosPendentes({ db: sistema.db, armazenamento, scanner: scannerFalso }),
    ).toEqual({ aprovados: 0, bloqueados: 0, falhas: 0 });
  });

  it('a file missing from storage stays pending (retried later)', async () => {
    const a = await enviar(montarPdf(BASE), 'nota.pdf');
    // Storage unavailable (or object missing): nothing is approved by accident.
    const fora = { ...armazenamento, ler: () => Promise.reject(new Error('NoSuchKey')) };
    const r = await verificarAnexosPendentes({
      db: sistema.db,
      armazenamento: fora,
      scanner: scannerFalso,
    });
    expect(r.falhas).toBe(1);
    const [linha] = await sistema.db.select().from(chamadoAnexos).where(eq(chamadoAnexos.id, a.id));
    expect(linha?.statusVerificacao).toBe('pendente');
  });

  it('reading a key that does not exist fails (no empty file served)', async () => {
    await expect(armazenamento.ler(randomUUID())).rejects.toThrow();
  });
});
