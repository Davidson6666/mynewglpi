// Attachment routes (docs/etapa-4.md, step 5): upload, list, 5-minute link, download.
// Criteria 6, 8, 9, 10, 11, 12 through the API, against the SeaweedFS from docker-compose.
import { MB } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { urlSemLink } from '../src/app.js';
import { gerarLink, lerLink, VALIDADE_LINK_MS } from '../src/anexos/link.js';
import { EICAR } from '../src/anexos/scanner.js';
import { auditoria, chamadoAnexos, chamados, sessoesLogin } from '../src/db/schema.js';
import {
  criarAppTeste,
  enviarArquivo,
  entrar,
  get,
  post,
  SEGREDO_LINK,
  type AppTeste,
} from './helpers/app.js';
import { cenarioAnexos, fotoComGps, MODELO, rodarVerificacao } from './helpers/anexos.js';
import { armazenamentoTeste } from './helpers/armazenamento.js';
import { criarChamado, encerrarConexoes, limparBanco, owner } from './helpers/db.js';
import { BASE, montarPdf } from './helpers/pdf.js';

let t: AppTeste;
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

// One app with upload ON (like a future production) and one OFF (like today).
let ligado: AppTeste;
beforeEach(async () => {
  await limparBanco();
  t ??= await criarAppTeste();
  ligado ??= await criarAppTeste({ envioAnexos: true });
});
afterAll(async () => {
  await ligado.app.close();
});

const armazenamento = armazenamentoTeste();
const acoes = async (acao: string) =>
  (await owner.db.select().from(auditoria)).filter((a) => a.acao === acao);

/** Pads a valid PDF to an exact size using trailing spaces after %%EOF. */
const pdfComTamanho = (bytes: number) =>
  Buffer.concat([montarPdf(BASE), Buffer.alloc(bytes - montarPdf(BASE).length, 0x20)]);

describe('upload switch (off until a real scanner exists)', () => {
  it('upload is refused while ANEXOS_ENVIO_ATIVO is off, even with a valid file', async () => {
    const { ch, dono } = await cenarioAnexos(ligado);
    const r = await enviarArquivo(
      t.app,
      `/api/chamados/${ch.id}/anexos`,
      dono.cookies,
      'a.pdf',
      montarPdf(BASE),
    );
    expect(r.statusCode).toBe(503);
    expect(r.json().mensagem).toContain('ainda não está disponível');
    expect(await owner.db.select().from(chamadoAnexos)).toEqual([]);
  });

  it('the default test configuration has the switch off', () => {
    expect(t.app.deps.anexos?.envioAtivo).toBe(false);
  });
});

describe('upload', () => {
  it('stores a photo without GPS and device data, pending, under a random key (criteria 6, 12)', async () => {
    const { ch, dono } = await cenarioAnexos(ligado);
    const r = await enviarArquivo(
      ligado.app,
      `/api/chamados/${ch.id}/anexos`,
      dono.cookies,
      'Viagem Joao 2026.jpg',
      await fotoComGps(),
    );
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ nome: 'Viagem Joao 2026.jpg', situacao: 'verificando' });
    const [a] = await owner.db.select().from(chamadoAnexos);
    expect(a).toMatchObject({ statusVerificacao: 'pendente', enviadoPorId: dono.usuario.id });
    expect(a?.arquivoStorageKey).not.toContain('Viagem');
    const guardado = await armazenamento.ler(a!.arquivoStorageKey);
    expect((await sharp(guardado).metadata()).exif).toBeUndefined();
    expect(guardado.includes(MODELO)).toBe(false);
    expect((await acoes('anexo_enviado'))[0]).toMatchObject({
      usuarioId: dono.usuario.id,
      entidadeId: a!.id,
    });
  });

  it('refuses a disguised file and records only the reason (criterion 7)', async () => {
    const { ch, dono } = await cenarioAnexos(ligado);
    const r = await enviarArquivo(
      ligado.app,
      `/api/chamados/${ch.id}/anexos`,
      dono.cookies,
      'foto.jpg',
      Buffer.from('MZ\x90\x00 programa'),
    );
    expect(r.statusCode).toBe(400);
    expect(r.json().mensagem).toContain('imagem');
    expect(await owner.db.select().from(chamadoAnexos)).toEqual([]);
    const [reg] = await acoes('anexo_recusado');
    expect(reg?.detalhes).toEqual({ motivo: 'tipo_nao_permitido', chamado_id: ch.id });
  });

  it('refuses a PDF with JavaScript, with the reason recorded', async () => {
    const { ch, dono } = await cenarioAnexos(ligado);
    const pdf = montarPdf([...BASE, '<< /S /JavaScript /JS (app.alert(1)) >>']);
    const r = await enviarArquivo(
      ligado.app,
      `/api/chamados/${ch.id}/anexos`,
      dono.cookies,
      'x.pdf',
      pdf,
    );
    expect(r.statusCode).toBe(400);
    expect((await acoes('anexo_recusado'))[0]?.detalhes).toMatchObject({
      motivo: 'pdf_javascript',
    });
  });

  it('refuses more than 10 MB (criterion 8)', async () => {
    const { ch, dono } = await cenarioAnexos(ligado);
    const r = await enviarArquivo(
      ligado.app,
      `/api/chamados/${ch.id}/anexos`,
      dono.cookies,
      'grande.pdf',
      pdfComTamanho(10 * MB + 1024),
    );
    expect(r.statusCode).toBe(413);
    expect(await owner.db.select().from(chamadoAnexos)).toEqual([]);
  });

  it('refuses a ticket above 25 MB or above 5 files (criterion 8)', async () => {
    const { c, ch, dono } = await cenarioAnexos(ligado);
    const url = `/api/chamados/${ch.id}/anexos`;
    for (let i = 0; i < 2; i++) {
      const r = await enviarArquivo(
        ligado.app,
        url,
        dono.cookies,
        `g${i}.pdf`,
        pdfComTamanho(10 * MB - 1024),
      );
      expect(r.statusCode).toBe(201);
    }
    const terceiro = await enviarArquivo(
      ligado.app,
      url,
      dono.cookies,
      'g3.pdf',
      pdfComTamanho(6 * MB),
    );
    expect(terceiro.statusCode).toBe(413);
    expect(terceiro.json().mensagem).toContain('25 MB');

    const outro = await criarChamado(c, { solicitanteId: dono.usuario.id });
    for (let i = 0; i < 5; i++) {
      expect(
        (
          await enviarArquivo(
            ligado.app,
            `/api/chamados/${outro.id}/anexos`,
            dono.cookies,
            'p.pdf',
            montarPdf(BASE),
          )
        ).statusCode,
      ).toBe(201);
    }
    const sexto = await enviarArquivo(
      ligado.app,
      `/api/chamados/${outro.id}/anexos`,
      dono.cookies,
      'p.pdf',
      montarPdf(BASE),
    );
    expect(sexto.statusCode).toBe(409);
    expect(sexto.json().mensagem).toContain('5 arquivos');
  });

  it('refuses a closed ticket and requires a file', async () => {
    const { ch, dono } = await cenarioAnexos(ligado);
    const url = `/api/chamados/${ch.id}/anexos`;
    expect((await post(ligado.app, url, {}, dono.cookies)).statusCode).toBeGreaterThanOrEqual(400);
    await owner.db.update(chamados).set({ status: 'resolvido' }).where(eq(chamados.id, ch.id));
    await owner.db
      .update(chamados)
      .set({ status: 'fechado', fechadoEm: new Date() })
      .where(eq(chamados.id, ch.id));
    const r = await enviarArquivo(ligado.app, url, dono.cookies, 'a.pdf', montarPdf(BASE));
    expect(r.statusCode).toBe(409);
  });

  it('a technician without atender_chamados cannot upload', async () => {
    const { ch, c } = await cenarioAnexos(ligado);
    const { usuarioLogado } = await import('./helpers/app.js');
    const leitor = await usuarioLogado(ligado.app, {
      perfis: ['tecnico'],
      carteira: [c.id],
      individuais: [{ permissao: 'atender_chamados', concedida: false }],
    });
    const r = await enviarArquivo(
      ligado.app,
      `/api/chamados/${ch.id}/anexos`,
      leitor.cookies,
      'a.pdf',
      montarPdf(BASE),
    );
    expect(r.statusCode).toBe(403);
  });
});

describe('pending and blocked files (criteria 9, 10)', () => {
  async function enviar(
    a: AppTeste,
    ch: { id: string },
    cookies: Record<string, string>,
    conteudo: Buffer,
    nome = 'nota.pdf',
  ) {
    const r = await enviarArquivo(a.app, `/api/chamados/${ch.id}/anexos`, cookies, nome, conteudo);
    expect(r.statusCode).toBe(201);
    return r.json<{ id: string }>().id;
  }

  it('nobody downloads a pending file, not even who sent it; approved ones can be downloaded', async () => {
    const { ch, dono, tec } = await cenarioAnexos(ligado);
    const id = await enviar(ligado, ch, dono.cookies, montarPdf(BASE));
    for (const quem of [dono, tec]) {
      expect((await post(ligado.app, `/api/anexos/${id}/link`, {}, quem.cookies)).statusCode).toBe(
        404,
      );
    }
    // A link forged for a pending file (signed with the real secret) still fails.
    const falso = gerarLink(
      { anexoId: id, usuarioId: dono.usuario.id, sessaoId: 'x' },
      SEGREDO_LINK,
    );
    expect(
      (await get(ligado.app, `/api/anexos/baixar/${falso.token}`, dono.cookies)).statusCode,
    ).toBe(404);

    expect(await rodarVerificacao()).toMatchObject({ aprovados: 1, bloqueados: 0 });
    const link = await post(ligado.app, `/api/anexos/${id}/link`, {}, dono.cookies);
    expect(link.statusCode).toBe(200);
    const baixado = await get(ligado.app, link.json().url, dono.cookies);
    expect(baixado.statusCode).toBe(200);
    expect(baixado.headers['content-type']).toBe('application/pdf');
    expect(baixado.headers['content-disposition']).toMatch(/^attachment;/);
    expect(baixado.headers['x-content-type-options']).toBe('nosniff');
    expect(baixado.headers['cache-control']).toContain('no-store');
    expect(baixado.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await acoes('anexo_baixado'))[0]).toMatchObject({
      usuarioId: dono.usuario.id,
      entidadeId: id,
    });
  });

  it('a blocked file is unavailable to the customer; the team sees the reason (criterion 10)', async () => {
    const { ch, dono, tec } = await cenarioAnexos(ligado);
    const id = await enviar(
      ligado,
      ch,
      dono.cookies,
      montarPdf([...BASE, `<< /X 1 >>\n%${EICAR}`]),
      'virus.pdf',
    );
    expect(await rodarVerificacao()).toMatchObject({ aprovados: 0, bloqueados: 1 });

    expect((await post(ligado.app, `/api/anexos/${id}/link`, {}, dono.cookies)).statusCode).toBe(
      404,
    );
    expect((await post(ligado.app, `/api/anexos/${id}/link`, {}, tec.cookies)).statusCode).toBe(
      404,
    );

    const doCliente = (await get(ligado.app, `/api/chamados/${ch.id}/anexos`, dono.cookies)).json();
    expect(doCliente.anexos[0]).toMatchObject({ situacao: 'indisponivel' });
    expect(JSON.stringify(doCliente)).not.toContain('Eicar');
    expect(doCliente.anexos[0]).not.toHaveProperty('motivoBloqueio');

    const daEquipe = (await get(ligado.app, `/api/chamados/${ch.id}/anexos`, tec.cookies)).json();
    expect(daEquipe.anexos[0]).toMatchObject({
      statusVerificacao: 'bloqueado',
      motivoBloqueio: 'Eicar-Test-Signature',
    });
  });

  it('the list shows "verificando" for a pending file and the limits', async () => {
    const { ch, dono } = await cenarioAnexos(ligado);
    await enviar(ligado, ch, dono.cookies, montarPdf(BASE));
    const l = (await get(ligado.app, `/api/chamados/${ch.id}/anexos`, dono.cookies)).json();
    expect(l.anexos[0].situacao).toBe('verificando');
    expect(l.limites).toEqual({ arquivos: 5, bytesPorArquivo: 10 * MB, bytesTotal: 25 * MB });
    expect(l.envioAtivo).toBe(true);
  });
});

describe('download link (criterion 11)', () => {
  async function aprovado(a: AppTeste) {
    const cen = await cenarioAnexos(a);
    const r = await enviarArquivo(
      a.app,
      `/api/chamados/${cen.ch.id}/anexos`,
      cen.dono.cookies,
      'relatório (final).pdf',
      montarPdf(BASE),
    );
    await rodarVerificacao();
    return { ...cen, id: r.json<{ id: string }>().id };
  }
  const pedirLink = async (a: AppTeste, id: string, cookies: Record<string, string>) =>
    (await post(a.app, `/api/anexos/${id}/link`, {}, cookies)).json<{
      url: string;
      expiraEm: string;
    }>();

  it('expires after 5 minutes: the same session is refused too', async () => {
    const { id, dono } = await aprovado(ligado);
    const { url, expiraEm } = await pedirLink(ligado, id, dono.cookies);
    expect(new Date(expiraEm).getTime() - Date.now()).toBeLessThanOrEqual(VALIDADE_LINK_MS);
    expect((await get(ligado.app, url, dono.cookies)).statusCode).toBe(200);

    const sessao = (await owner.db.select().from(sessoesLogin))[0]!;
    const velho = gerarLink(
      { anexoId: id, usuarioId: dono.usuario.id, sessaoId: sessao.id },
      SEGREDO_LINK,
      Date.now() - VALIDADE_LINK_MS - 1000,
    );
    const r = await get(ligado.app, `/api/anexos/baixar/${velho.token}`, dono.cookies);
    expect(r.statusCode).toBe(404);
    // The unit check of the token itself.
    expect(lerLink(velho.token, SEGREDO_LINK)).toBeNull();
    expect(lerLink(velho.token, SEGREDO_LINK, Date.now() - VALIDADE_LINK_MS)).not.toBeNull();
  });

  it('a VALID link copied to another login session fails because of the session', async () => {
    const { id, dono } = await aprovado(ligado);
    const { url } = await pedirLink(ligado, id, dono.cookies);
    // Same person, another device/login: different session.
    const outraSessao = await entrar(ligado.app, dono.usuario);
    expect(outraSessao.glpi_sessao).not.toBe(dono.cookies.glpi_sessao);
    const r = await get(ligado.app, url, outraSessao);
    expect(r.statusCode).toBe(404);
    // The original session still works (not expired yet).
    expect((await get(ligado.app, url, dono.cookies)).statusCode).toBe(200);
  });

  it('a VALID link copied to another person fails; unauthenticated gets 401; audited', async () => {
    const { id, dono, c, naUnidade } = await aprovado(ligado);
    const { url } = await pedirLink(ligado, id, dono.cookies);
    const { usuarioLogado } = await import('./helpers/app.js');
    const colega = await usuarioLogado(ligado.app, {
      perfis: ['cliente'],
      clientes: [c.id],
      unidades: naUnidade,
    });
    const estranho = await usuarioLogado(ligado.app, {
      perfis: ['cliente'],
      clientes: [(await (await import('./helpers/db.js')).criarCliente()).id],
    });
    const tecnicoDeFora = await usuarioLogado(ligado.app, { perfis: ['gestor'] });

    for (const quem of [colega, estranho, tecnicoDeFora]) {
      const r = await get(ligado.app, url, quem.cookies);
      expect(r.statusCode).toBe(404);
      expect(r.json()).toEqual({ mensagem: 'Não encontramos o que você procurou.' });
    }
    expect((await get(ligado.app, url)).statusCode).toBe(401);
    const negados = await acoes('acesso_negado');
    expect(negados.map((n) => n.usuarioId).sort()).toEqual(
      [colega.usuario.id, estranho.usuario.id, tecnicoDeFora.usuario.id].sort(),
    );
    expect(negados[0]?.detalhes).toMatchObject({ recurso: 'chamado_anexos', recurso_id: id });
  });

  it('a tampered or truncated token fails', async () => {
    const { id, dono } = await aprovado(ligado);
    const { url } = await pedirLink(ligado, id, dono.cookies);
    const token = url.split('/').pop()!;
    const [corpo, assinatura] = token.split('.');
    const adulterado = `${Buffer.from(JSON.stringify({ a: id, u: 'x', s: 'y', e: Date.now() + 1e9 })).toString('base64url')}.${assinatura}`;
    for (const ruim of [
      adulterado,
      `${corpo}.`,
      corpo!,
      `${corpo}.${assinatura}x`,
      'abc.def.ghi',
    ]) {
      expect((await get(ligado.app, `/api/anexos/baixar/${ruim}`, dono.cookies)).statusCode).toBe(
        404,
      );
    }
  });

  it('the download name is display-only and safe in the header', async () => {
    const { id, dono } = await aprovado(ligado);
    const { url } = await pedirLink(ligado, id, dono.cookies);
    const r = await get(ligado.app, url, dono.cookies);
    const cab = String(r.headers['content-disposition']);
    expect(cab).toContain("filename*=UTF-8''relat%C3%B3rio%20%28final%29.pdf");
    expect(cab).not.toMatch(/[\r\n]/);
  });

  it('deactivating the user cuts the download at once, even with a valid link', async () => {
    const { id, dono } = await aprovado(ligado);
    const { url } = await pedirLink(ligado, id, dono.cookies);
    const { usuarios } = await import('../src/db/schema.js');
    await owner.db.update(usuarios).set({ ativo: false }).where(eq(usuarios.id, dono.usuario.id));
    expect((await get(ligado.app, url, dono.cookies)).statusCode).toBe(401);
  });

  it('the token never reaches the logs', async () => {
    const { id, dono } = await aprovado(ligado);
    const { url } = await pedirLink(ligado, id, dono.cookies);
    ligado.logs.length = 0;
    await get(ligado.app, url, dono.cookies);
    const token = url.split('/').pop()!;
    expect(ligado.logs.join('')).not.toContain(token);
    expect(ligado.logs.join('')).toContain('/api/anexos/baixar/[link]');
    expect(urlSemLink('/api/anexos/baixar/abc.def?x=1')).toBe('/api/anexos/baixar/[link]?x=1');
    expect(urlSemLink('/api/chamados')).toBe('/api/chamados');
  });
});
