// XLSX import (read-excel-file), with the limits required in docs/etapa-2.md: 5 MB file,
// 5,000 rows and uncompressed size (zip bombs). Real spreadsheets are built with fflate.
import { strToU8, zipSync } from 'fflate';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clientes } from '../src/db/schema.js';
import { TAMANHO_DESCOMPACTADO_MAXIMO, tamanhoDescompactado } from '../src/importacao/leitura.js';
import { criarAppTeste, post, usuarioLogado, type Cookies } from './helpers/app.js';
import { encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let app: FastifyInstance;
beforeAll(async () => {
  ({ app } = await criarAppTeste());
});
afterAll(async () => {
  await app.close();
  await encerrarConexoes();
});
beforeEach(limparBanco);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Minimal valid XLSX with one sheet; numbers stay numeric (like Excel does). */
function xlsx(linhas: (string | number)[][]): Buffer {
  const coluna = (i: number) => String.fromCharCode(65 + i);
  const sheet = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${linhas
    .map(
      (l, r) =>
        `<row r="${r + 1}">${l
          .map((v, c) =>
            typeof v === 'number'
              ? `<c r="${coluna(c)}${r + 1}"><v>${v}</v></c>`
              : `<c r="${coluna(c)}${r + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`,
          )
          .join('')}</row>`,
    )
    .join('')}</sheetData></worksheet>`;
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
      '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
      'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Planilha1" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
      'xl/worksheets/sheet1.xml': strToU8(sheet),
    }),
  );
}

const envio = (nomeArquivo: string, bytes: Buffer, tipo = 'clientes') => ({
  tipo,
  nomeArquivo,
  conteudoBase64: bytes.toString('base64'),
});

async function gestor(): Promise<Cookies> {
  return (await usuarioLogado(app, { perfis: ['gestor'] })).cookies;
}

describe('XLSX import', () => {
  it('imports an Excel file; a numeric CNPJ keeps its leading zero', async () => {
    // 01.234.567/0001-95 (a made-up number) typed as a number in Excel loses the leading zero.
    const arquivo = xlsx([
      ['Código do cliente', 'Razão social', 'CNPJ'],
      ['CLIN-01', 'Clínica Exemplo', 1234567000195],
      ['', 'Sem código', ''],
    ]);
    const cookies = await gestor();
    const previa = await post(
      app,
      '/api/importacao/previa',
      envio('clientes.xlsx', arquivo),
      cookies,
    );
    expect(previa.json()).toMatchObject({ total: 2, validas: 1, comErro: 1 });
    const r = await post(
      app,
      '/api/importacao/confirmar',
      envio('clientes.xlsx', arquivo),
      cookies,
    );
    expect(r.json()).toEqual({ importadas: 1, comErro: 1 });
    const [c] = await owner.db.select().from(clientes).where(eq(clientes.codigoCliente, 'CLIN-01'));
    expect(c?.cnpj).toBe('01234567000195');
  });

  it('refuses a zip bomb before decompressing it', async () => {
    const bomba = Buffer.from(
      zipSync(
        { 'xl/worksheets/sheet1.xml': new Uint8Array(TAMANHO_DESCOMPACTADO_MAXIMO + 1024) },
        { level: 9 },
      ),
    );
    expect(bomba.length).toBeLessThan(1024 * 1024);
    expect(tamanhoDescompactado(bomba)).toBeGreaterThan(TAMANHO_DESCOMPACTADO_MAXIMO);
    const r = await post(app, '/api/importacao/previa', envio('bomba.xlsx', bomba), await gestor());
    expect(r.statusCode).toBe(413);
    expect(r.json().mensagem).toMatch(/grande demais depois de descompactada/);
  });

  it('refuses a broken or fake .xlsx and more than 5,000 rows', async () => {
    const cookies = await gestor();
    const falso = await post(
      app,
      '/api/importacao/previa',
      envio('lista.xlsx', Buffer.from('não é zip')),
      cookies,
    );
    expect(falso.statusCode).toBe(415);
    const linhas: (string | number)[][] = [['codigo_cliente', 'razao_social']];
    for (let i = 0; i < 5001; i++) linhas.push([`C${i}`, `Cliente ${i}`]);
    const grande = await post(
      app,
      '/api/importacao/previa',
      envio('grande.xlsx', xlsx(linhas)),
      cookies,
    );
    expect(grande.statusCode).toBe(400);
    expect(grande.json().mensagem).toMatch(/5000/);
  });
});
