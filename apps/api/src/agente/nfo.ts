// The msinfo32 file (.nfo) of a machine (David, 2026-10-30; docs/superpowers/specs/2026-10-30-inventario-ampliado-e-nfo-design.md).
// The agent sends the gzip of the file it made for an action `gerar_nfo`; the server checks it WITHOUT expanding it in memory, keeps
// it gzipped in the private object store and records a row (insert only). The team with `baixar_nfo` lists and downloads it; every
// download goes to the audit. The portal never reaches any of this. The file carries processes, environment variables and user
// names: it is never logged, never put in the audit and never offered as anything but a download.
import {
  NFO_LIMITE_COMPACTADO_BYTES,
  NFO_ZIP_LIMITE_COMPACTADO_BYTES,
  NFO_ZIP_MAXIMO_ARQUIVOS,
  NFO_LIMITE_DESCOMPACTADO_BYTES,
  idParamSchema,
  type NfoDaMaquina,
  type NfoDoCliente,
} from '@glpi/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { createHash, randomUUID } from 'node:crypto';
import { Readable, Transform, pipeline } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { z } from 'zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { agente, exigir, usuarioObrigatorio } from '../autorizacao.js';
import { clientes, maquinaNfo, maquinas, usuarios } from '../db/schema.js';
import { ErroHttp } from '../erros.js';
import { zipDeGzips, type EntradaDoZip } from './zip.js';

export class ErroNfoInvalido extends Error {}

/**
 * The text at the start of the file. msinfo32 writes UTF-16 LE with a byte-order mark (FF FE) on Windows, measured on 2026-10-30;
 * UTF-8 (with or without its mark) is accepted too. Anything else is read as UTF-8 and refused by the checks that follow.
 */
export function textoDoComeco(comeco: Buffer): string {
  if (comeco[0] === 0xff && comeco[1] === 0xfe) {
    return comeco.subarray(2).toString('utf16le').replace(/^﻿/, '');
  }
  if (comeco[0] === 0xef && comeco[1] === 0xbb && comeco[2] === 0xbf) {
    return comeco.subarray(3).toString('utf8');
  }
  return comeco.toString('utf8');
}

/**
 * Checks the gzip body: the gzip header, the expansion counted in a stream (never more than the limit, never all in memory) and the
 * start of the text (an XML whose root is MsInfo). Returns the expanded size and the SHA-256 of the gzip.
 */
export function validarNfoGzip(corpo: Buffer): Promise<{ tamanho: number; sha256: string }> {
  if (corpo.length < 18 || corpo[0] !== 0x1f || corpo[1] !== 0x8b) {
    return Promise.reject(new ErroNfoInvalido('nao_e_gzip'));
  }
  const sha256 = createHash('sha256').update(corpo).digest('hex');
  return new Promise((resolve, reject) => {
    const gunzip = createGunzip();
    let total = 0;
    let comeco = Buffer.alloc(0);
    let acabou = false;
    const falhar = (motivo: string) => {
      if (acabou) return;
      acabou = true;
      gunzip.destroy();
      reject(new ErroNfoInvalido(motivo));
    };
    gunzip.on('data', (parte: Buffer) => {
      if (acabou) return;
      total += parte.length;
      if (total > NFO_LIMITE_DESCOMPACTADO_BYTES) return falhar('grande_demais');
      if (comeco.length < 4096)
        comeco = Buffer.concat([comeco, parte.subarray(0, 4096 - comeco.length)]);
    });
    gunzip.on('error', () => falhar('gzip_invalido'));
    gunzip.on('end', () => {
      if (acabou) return;
      const texto = textoDoComeco(comeco);
      if (!texto.startsWith('<?xml') || !texto.includes('<MsInfo')) return falhar('nao_e_msinfo');
      acabou = true;
      resolve({ tamanho: total, sha256 });
    });
    gunzip.end(corpo);
  });
}

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string } }).cause?.message ?? '';
  return `${(e as Error).message ?? ''} ${causa}`;
}

/** A file name that cannot break a header or climb a folder: letters, digits, dot, underscore and hyphen only. */
export function nomeSeguroDeArquivo(nome: string): string {
  const limpo = nome
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[._-]+/, '')
    .slice(0, 80);
  return limpo || 'maquina';
}

// The ids of the files to put in one zip, as a comma list in the query (a plain link downloads it).
const zipQuerySchema = z
  .object({
    ids: z
      .string()
      .transform((s) => s.split(','))
      .pipe(
        z
          .array(z.uuid())
          .min(1)
          .max(NFO_ZIP_MAXIMO_ARQUIVOS)
          .refine((ids) => new Set(ids).size === ids.length),
      ),
  })
  .strict();

const nfoParamsSchema = z.object({ id: z.uuid(), nfoId: z.uuid() }).strict();

export function rotasNfo(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  // The agent's body is the raw gzip: this content type is used by nobody else, so the parser is registered once, here.
  app.addContentTypeParser(
    'application/gzip',
    { parseAs: 'buffer', bodyLimit: NFO_LIMITE_COMPACTADO_BYTES },
    (_req, corpo, feito) => feito(null, corpo),
  );

  // ---------- The agent sends the file of an action of its own ----------
  app.post(
    '/api/agente/acoes/:id/nfo',
    { config: agente, bodyLimit: NFO_LIMITE_COMPACTADO_BYTES, schema: { params: idParamSchema } },
    async (req, reply): Promise<{ id: string }> => {
      if (!req.credencialAgente) throw new ErroHttp(401, 'Agente não autorizado.');
      const { tokenHash, impressao } = req.credencialAgente;
      const armazenamento = app.deps.anexos?.armazenamento;
      if (!armazenamento) {
        throw new ErroHttp(
          503,
          'O armazenamento de arquivos ainda não está configurado neste servidor.',
        );
      }
      const corpo = req.body;
      if (!Buffer.isBuffer(corpo))
        throw new ErroHttp(400, 'O arquivo precisa vir compactado (gzip).');
      let validado: { tamanho: number; sha256: string };
      try {
        validado = await validarNfoGzip(corpo);
      } catch (e) {
        if (e instanceof ErroNfoInvalido)
          throw new ErroHttp(400, 'O arquivo enviado não é um relatório do msinfo32 válido.');
        throw e;
      }
      const nfoId = randomUUID();
      try {
        const registrado = await req.comoUsuario(async (tx) => {
          const r = await tx.execute<{ r: string | null }>(
            sql`select nfo_registrar(${tokenHash}, ${impressao}, ${req.params.id}::uuid, ${nfoId}::uuid, ${validado.tamanho}::integer,
              ${corpo.length}::integer, ${validado.sha256}, ${app.deps.config.NFO_RETENCAO_DIAS}::integer) as r`,
          );
          const chave = r.rows[0]?.r ?? null;
          if (chave === null) return false;
          // Inside the transaction: if the store fails, the row is rolled back and nothing is left half done.
          await armazenamento.gravar(chave, corpo, 'application/gzip');
          return true;
        });
        if (!registrado) throw new ErroHttp(401, 'Agente não autorizado.');
      } catch (e) {
        if (e instanceof ErroHttp) throw e;
        const m = mensagemDoBanco(e);
        if (m.includes('nfo_ja_enviado'))
          throw new ErroHttp(409, 'O arquivo desta ação já foi enviado.');
        if (m.includes('acao_nao_e_sua') || m.includes('maquina_indisponivel')) {
          throw new ErroHttp(404, 'Ação não encontrada.');
        }
        if (m.includes('acao_invalida'))
          throw new ErroHttp(422, 'Esta ação não está esperando um arquivo.');
        if (m.includes('dados_invalidos'))
          throw new ErroHttp(400, 'Os dados do arquivo estão fora do combinado.');
        throw e;
      }
      void reply.status(201);
      return { id: nfoId };
    },
  );

  // ---------- The team lists ----------
  app.get(
    '/api/maquinas/:id/nfo',
    { config: exigir('baixar_nfo'), schema: { params: idParamSchema } },
    async (req): Promise<NfoDaMaquina[]> => {
      const linhas = await req.comoUsuario(async (tx) => {
        const [m] = await tx
          .select({ id: maquinas.id })
          .from(maquinas)
          .where(eq(maquinas.id, req.params.id));
        if (!m) return null;
        return tx
          .select({
            id: maquinaNfo.id,
            acaoId: maquinaNfo.acaoId,
            geradoEm: maquinaNfo.geradoEm,
            pedidoPor: usuarios.nome,
            tamanhoBytes: maquinaNfo.tamanhoBytes,
            tamanhoCompactadoBytes: maquinaNfo.tamanhoCompactadoBytes,
          })
          .from(maquinaNfo)
          .leftJoin(usuarios, eq(usuarios.id, maquinaNfo.pedidoPorId))
          .where(eq(maquinaNfo.maquinaId, req.params.id))
          .orderBy(desc(maquinaNfo.geradoEm))
          .limit(100);
      });
      if (!linhas) return naoEncontrado(req, 'maquinas', req.params.id);
      return linhas.map((l) => ({
        id: l.id,
        acaoId: l.acaoId,
        geradoEm: l.geradoEm.toISOString(),
        pedidoPor: l.pedidoPor,
        tamanhoBytes: l.tamanhoBytes,
        tamanhoCompactadoBytes: l.tamanhoCompactadoBytes,
      }));
    },
  );

  // ---------- The central list of a customer: every file of every machine, with the name of the machine ----------
  app.get(
    '/api/clientes/:id/nfo',
    { config: exigir('baixar_nfo'), schema: { params: idParamSchema } },
    async (req): Promise<NfoDoCliente[]> => {
      const linhas = await req.comoUsuario(async (tx) => {
        const [c] = await tx
          .select({ id: clientes.id })
          .from(clientes)
          .where(eq(clientes.id, req.params.id));
        if (!c) return null;
        return tx
          .select({
            id: maquinaNfo.id,
            acaoId: maquinaNfo.acaoId,
            geradoEm: maquinaNfo.geradoEm,
            pedidoPor: usuarios.nome,
            tamanhoBytes: maquinaNfo.tamanhoBytes,
            tamanhoCompactadoBytes: maquinaNfo.tamanhoCompactadoBytes,
            maquinaId: maquinaNfo.maquinaId,
            maquinaNome: maquinas.nome,
          })
          .from(maquinaNfo)
          .innerJoin(maquinas, eq(maquinas.id, maquinaNfo.maquinaId))
          .leftJoin(usuarios, eq(usuarios.id, maquinaNfo.pedidoPorId))
          .where(eq(maquinaNfo.clienteId, req.params.id))
          .orderBy(desc(maquinaNfo.geradoEm))
          .limit(500);
      });
      if (!linhas) return naoEncontrado(req, 'clientes', req.params.id);
      return linhas.map((l) => ({
        id: l.id,
        acaoId: l.acaoId,
        geradoEm: l.geradoEm.toISOString(),
        pedidoPor: l.pedidoPor,
        tamanhoBytes: l.tamanhoBytes,
        tamanhoCompactadoBytes: l.tamanhoCompactadoBytes,
        maquinaId: l.maquinaId,
        maquinaNome: l.maquinaNome,
      }));
    },
  );

  // ---------- Many files of a customer in ONE zip (every file audited BEFORE the zip leaves) ----------
  app.get(
    '/api/clientes/:id/nfo/zip',
    {
      config: exigir('baixar_nfo'),
      schema: { params: idParamSchema, querystring: zipQuerySchema },
    },
    async (req, reply) => {
      const armazenamento = app.deps.anexos?.armazenamento;
      if (!armazenamento) {
        throw new ErroHttp(
          503,
          'O armazenamento de arquivos ainda não está configurado neste servidor.',
        );
      }
      const usuario = usuarioObrigatorio(req);
      const ids = req.query.ids;
      const achados = await req.comoUsuario(async (tx) => {
        const [c] = await tx
          .select({ id: clientes.id, nome: clientes.nomeFantasia, razao: clientes.razaoSocial })
          .from(clientes)
          .where(eq(clientes.id, req.params.id));
        if (!c) return null;
        const linhas = await tx
          .select({
            id: maquinaNfo.id,
            chave: maquinaNfo.chaveObjeto,
            maquinaId: maquinaNfo.maquinaId,
            geradoEm: maquinaNfo.geradoEm,
            compactado: maquinaNfo.tamanhoCompactadoBytes,
            maquina: maquinas.nome,
          })
          .from(maquinaNfo)
          .innerJoin(maquinas, eq(maquinas.id, maquinaNfo.maquinaId))
          .where(and(eq(maquinaNfo.clienteId, req.params.id), inArray(maquinaNfo.id, ids)));
        // One id that is not of this customer (or does not exist) drops the whole request: nothing is delivered or audited.
        if (linhas.length !== ids.length) return null;
        if (linhas.reduce((n, l) => n + l.compactado, 0) > NFO_ZIP_LIMITE_COMPACTADO_BYTES) {
          throw new ErroHttp(400, 'Os arquivos marcados somam demais. Baixe em duas partes.');
        }
        for (const l of linhas) {
          await registrarAuditoria(tx, {
            acao: 'nfo_baixado',
            usuarioId: usuario.id,
            entidade: 'maquinas',
            entidadeId: l.maquinaId,
            clienteId: req.params.id,
            ip: req.ip,
          });
        }
        return { cliente: c, linhas };
      });
      if (!achados) return naoEncontrado(req, 'clientes', req.params.id);

      const porId = new Map(achados.linhas.map((l) => [l.id, l]));
      const usados = new Set<string>();
      const entradas: EntradaDoZip[] = ids.map((id) => {
        const l = porId.get(id)!;
        const base = `${nomeSeguroDeArquivo(l.maquina)}_${l.geradoEm.toISOString().slice(0, 10)}`;
        let nome = `${base}.nfo`;
        for (let n = 2; usados.has(nome); n++) nome = `${base}_${n}.nfo`;
        usados.add(nome);
        return { nome, data: l.geradoEm, gz: () => armazenamento.ler(l.chave) };
      });
      const arquivoZip = `msinfo32_${nomeSeguroDeArquivo(achados.cliente.nome ?? achados.cliente.razao)}_${new Date().toISOString().slice(0, 10)}.zip`;
      return reply
        .header('Content-Type', 'application/zip')
        .header('Content-Disposition', `attachment; filename="${arquivoZip}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'no-store')
        .send(Readable.from(zipDeGzips(entradas, NFO_LIMITE_DESCOMPACTADO_BYTES)));
    },
  );

  // ---------- The team downloads (audited BEFORE the file leaves) ----------
  app.get(
    '/api/maquinas/:id/nfo/:nfoId/arquivo',
    { config: exigir('baixar_nfo'), schema: { params: nfoParamsSchema } },
    async (req, reply) => {
      const armazenamento = app.deps.anexos?.armazenamento;
      if (!armazenamento) {
        throw new ErroHttp(
          503,
          'O armazenamento de arquivos ainda não está configurado neste servidor.',
        );
      }
      const usuario = usuarioObrigatorio(req);
      const linha = await req.comoUsuario(async (tx) => {
        const [l] = await tx
          .select({
            chave: maquinaNfo.chaveObjeto,
            clienteId: maquinaNfo.clienteId,
            geradoEm: maquinaNfo.geradoEm,
            maquina: maquinas.nome,
          })
          .from(maquinaNfo)
          .innerJoin(maquinas, eq(maquinas.id, maquinaNfo.maquinaId))
          .where(and(eq(maquinaNfo.id, req.params.nfoId), eq(maquinaNfo.maquinaId, req.params.id)));
        if (!l) return null;
        await registrarAuditoria(tx, {
          acao: 'nfo_baixado',
          usuarioId: usuario.id,
          entidade: 'maquinas',
          entidadeId: req.params.id,
          clienteId: l.clienteId,
          ip: req.ip,
        });
        return l;
      });
      if (!linha) return naoEncontrado(req, 'maquinas', req.params.id);
      const gz = await armazenamento.ler(linha.chave);
      let total = 0;
      const limite = new Transform({
        transform(parte: Buffer, _enc, feito) {
          total += parte.length;
          if (total > NFO_LIMITE_DESCOMPACTADO_BYTES)
            return feito(new Error('arquivo grande demais'));
          feito(null, parte);
        },
      });
      const fluxo = pipeline(Readable.from([gz]), createGunzip(), limite, () => undefined);
      const nome = `${nomeSeguroDeArquivo(linha.maquina)}_${linha.geradoEm.toISOString().slice(0, 10)}.nfo`;
      return reply
        .header('Content-Type', 'application/octet-stream')
        .header('Content-Disposition', `attachment; filename="${nome}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'no-store')
        .send(fluxo);
    },
  );
}
