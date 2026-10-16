import {
  clienteSchema,
  criarMaquinaSchema,
  setorSchema,
  unidadeSchema,
  type TipoImportacao,
} from '@glpi/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { Tx } from '../db/cliente.js';
import { clientes, maquinaTags, maquinas, setores, tags, unidades } from '../db/schema.js';
import { ErroHttp } from '../erros.js';
import type { Planilha } from './leitura.js';
import { MODELOS } from './modelos.js';

// Row-by-row validation of an import. Nothing is written here; `gravar` writes only the
// valid rows, after the user confirms (criterion 10).

export interface LinhaValidada {
  numero: number;
  erros: string[];
  resumo: string;
  registro: Registro | null;
}

type Registro =
  | { tipo: 'clientes'; valores: typeof clientes.$inferInsert }
  | { tipo: 'unidades'; valores: typeof unidades.$inferInsert }
  | { tipo: 'setores'; valores: typeof setores.$inferInsert }
  | { tipo: 'maquinas'; valores: typeof maquinas.$inferInsert; tags: string[] };

const maquinaImportacaoSchema = criarMaquinaSchema.omit({
  clienteId: true,
  unidadeId: true,
  setorId: true,
});

// API keys -> spreadsheet column names, to point errors at the right column.
const COLUNA_DO_CAMPO: Record<string, string> = {
  codigoCliente: 'codigo_cliente',
  razaoSocial: 'razao_social',
  nomeFantasia: 'nome_fantasia',
  responsavelLocal: 'responsavel_local',
  usuarioAtual: 'usuario_atual',
  sistemaOperacional: 'sistema_operacional',
  ipInterno: 'ip_interno',
  anydeskId: 'anydesk_id',
  garantiaAte: 'garantia_ate',
  notaFiscal: 'nota_fiscal',
};

function errosDoZod(e: z.ZodError): string[] {
  return e.issues.map((i) => {
    const campo = String(i.path[0] ?? '');
    return `${COLUNA_DO_CAMPO[campo] ?? campo}: ${i.message}`;
  });
}

/** dd/mm/aaaa -> aaaa-mm-dd (null when empty, undefined when invalid). */
function dataBr(v: string): string | null | undefined {
  if (!v) return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (!m) return undefined;
  const [, dia = '', mes = '', ano = ''] = m;
  const iso = `${ano}-${mes.padStart(2, '0')}-${dia.padStart(2, '0')}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? undefined : iso;
}

const chave = (...partes: string[]) => partes.map((p) => p.toLowerCase()).join('\u0000');

export async function validar(tx: Tx, tipo: TipoImportacao, p: Planilha): Promise<LinhaValidada[]> {
  const faltando = MODELOS[tipo].filter((c) => c.obrigatoria && !p.cabecalho.includes(c.nome));
  if (faltando.length) {
    throw new ErroHttp(
      400,
      `A planilha não tem as colunas obrigatórias: ${faltando.map((c) => c.nome).join(', ')}. Baixe o modelo e confira o cabeçalho.`,
    );
  }
  const indice = new Map(p.cabecalho.map((c, i) => [c, i]));
  const ler = (celulas: string[], coluna: string) => {
    const i = indice.get(coluna);
    return i === undefined ? '' : (celulas[i] ?? '');
  };

  // Customers referenced by code (RLS: only those the user may see).
  const codigos = [
    ...new Set(p.linhas.map((l) => ler(l.celulas, 'codigo_cliente').toUpperCase()).filter(Boolean)),
  ];
  const clientesPorCodigo = new Map(
    (codigos.length
      ? await tx
          .select({
            id: clientes.id,
            codigo: clientes.codigoCliente,
            nome: clientes.razaoSocial,
            cnpj: clientes.cnpj,
          })
          .from(clientes)
          .where(inArray(clientes.codigoCliente, codigos))
      : []
    ).map((c) => [c.codigo, c]),
  );
  const idsClientes = [...clientesPorCodigo.values()].map((c) => c.id);

  const unidadesExistentes = idsClientes.length
    ? await tx
        .select()
        .from(unidades)
        .where(and(inArray(unidades.clienteId, idsClientes), eq(unidades.ativo, true)))
    : [];
  const unidadePorNome = new Map(unidadesExistentes.map((u) => [chave(u.clienteId, u.nome), u]));

  // Machines only: sectors and existing patrimonio/serial, loaded once (not per row).
  const setorPorNome = new Map<string, string>();
  const valoresExistentes = new Set<string>();
  if (tipo === 'maquinas' && idsClientes.length) {
    const ss = await tx
      .select({ id: setores.id, unidadeId: setores.unidadeId, nome: setores.nome })
      .from(setores)
      .where(and(inArray(setores.clienteId, idsClientes), eq(setores.ativo, true)));
    for (const x of ss) setorPorNome.set(chave(x.unidadeId, x.nome), x.id);
    const ms = await tx
      .select({
        clienteId: maquinas.clienteId,
        patrimonio: maquinas.patrimonio,
        serial: maquinas.serial,
      })
      .from(maquinas)
      .where(inArray(maquinas.clienteId, idsClientes));
    for (const m of ms) {
      if (m.patrimonio) valoresExistentes.add(chave(m.clienteId, 'patrimonio', m.patrimonio));
      if (m.serial) valoresExistentes.add(chave(m.clienteId, 'serial', m.serial));
    }
  }

  const resultado: LinhaValidada[] = [];
  const vistos = new Set<string>();
  const novaLinha = (numero: number, erros: string[], resumo: string, registro: Registro | null) =>
    resultado.push({ numero, erros, resumo, registro: erros.length ? null : registro });

  if (tipo === 'clientes') {
    const cnpjs = p.linhas.map((l) => ler(l.celulas, 'cnpj').replace(/\D/g, '')).filter(Boolean);
    const cnpjsExistentes = new Set(
      cnpjs.length
        ? (
            await tx
              .select({ c: clientes.cnpj })
              .from(clientes)
              .where(inArray(clientes.cnpj, cnpjs))
          ).map((x) => x.c)
        : [],
    );
    for (const l of p.linhas) {
      const r = clienteSchema.safeParse({
        codigoCliente: ler(l.celulas, 'codigo_cliente'),
        razaoSocial: ler(l.celulas, 'razao_social'),
        nomeFantasia: ler(l.celulas, 'nome_fantasia'),
        cnpj: ler(l.celulas, 'cnpj'),
        endereco: ler(l.celulas, 'endereco'),
      });
      const erros = r.success ? [] : errosDoZod(r.error);
      if (r.success) {
        const { codigoCliente, cnpj } = r.data;
        if (clientesPorCodigo.has(codigoCliente))
          erros.push(`codigo_cliente: já existe um cliente com o código ${codigoCliente}.`);
        if (vistos.has(`c:${codigoCliente}`))
          erros.push('codigo_cliente: código repetido nesta planilha.');
        vistos.add(`c:${codigoCliente}`);
        if (cnpj) {
          if (cnpjsExistentes.has(cnpj)) erros.push('cnpj: já existe um cliente com este CNPJ.');
          if (vistos.has(`j:${cnpj}`)) erros.push('cnpj: CNPJ repetido nesta planilha.');
          vistos.add(`j:${cnpj}`);
        }
      }
      novaLinha(
        l.numero,
        erros,
        r.success
          ? `${r.data.codigoCliente} · ${r.data.razaoSocial}`
          : ler(l.celulas, 'razao_social'),
        r.success ? { tipo, valores: { id: randomUUID(), ...r.data } } : null,
      );
    }
    return resultado;
  }

  for (const l of p.linhas) {
    const codigo = ler(l.celulas, 'codigo_cliente').toUpperCase();
    const cliente = clientesPorCodigo.get(codigo);
    const erros: string[] = [];
    if (!codigo) erros.push('codigo_cliente: informe o código do cliente.');
    else if (!cliente) erros.push(`codigo_cliente: cliente ${codigo} não encontrado.`);

    if (tipo === 'unidades') {
      const r = unidadeSchema.safeParse({
        nome: ler(l.celulas, 'nome'),
        endereco: ler(l.celulas, 'endereco'),
        responsavelLocal: ler(l.celulas, 'responsavel_local'),
      });
      if (!r.success) erros.push(...errosDoZod(r.error));
      if (cliente && r.success) {
        const k = chave(cliente.id, r.data.nome);
        if (unidadePorNome.has(k)) erros.push(`nome: o cliente já tem a unidade "${r.data.nome}".`);
        if (vistos.has(k)) erros.push('nome: unidade repetida nesta planilha.');
        vistos.add(k);
      }
      novaLinha(
        l.numero,
        erros,
        `${codigo} · ${ler(l.celulas, 'nome')}`,
        cliente && r.success
          ? { tipo, valores: { id: randomUUID(), clienteId: cliente.id, ...r.data } }
          : null,
      );
      continue;
    }

    const nomeUnidade = ler(l.celulas, 'unidade');
    const unidade = cliente ? unidadePorNome.get(chave(cliente.id, nomeUnidade)) : undefined;
    if (!nomeUnidade) erros.push('unidade: informe a unidade.');
    else if (cliente && !unidade)
      erros.push(`unidade: "${nomeUnidade}" não encontrada no cliente ${codigo}.`);

    if (tipo === 'setores') {
      const r = setorSchema.safeParse({ nome: ler(l.celulas, 'nome') });
      if (!r.success) erros.push(...errosDoZod(r.error));
      novaLinha(
        l.numero,
        erros,
        `${codigo} · ${nomeUnidade} · ${ler(l.celulas, 'nome')}`,
        unidade && r.success
          ? {
              tipo,
              valores: {
                id: randomUUID(),
                clienteId: unidade.clienteId,
                unidadeId: unidade.id,
                ...r.data,
              },
            }
          : null,
      );
      continue;
    }

    // tipo === 'maquinas'
    const garantia = dataBr(ler(l.celulas, 'garantia_ate'));
    if (garantia === undefined) erros.push('garantia_ate: use o formato dd/mm/aaaa.');
    const r = maquinaImportacaoSchema.safeParse({
      nome: ler(l.celulas, 'nome'),
      patrimonio: ler(l.celulas, 'patrimonio'),
      serial: ler(l.celulas, 'serial'),
      usuarioAtual: ler(l.celulas, 'usuario_atual'),
      sistemaOperacional: ler(l.celulas, 'sistema_operacional'),
      ipInterno: ler(l.celulas, 'ip_interno'),
      anydeskId: ler(l.celulas, 'anydesk_id'),
      garantiaAte: garantia ?? null,
      notaFiscal: ler(l.celulas, 'nota_fiscal'),
      tags: ler(l.celulas, 'tags')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    });
    if (!r.success) erros.push(...errosDoZod(r.error));
    const resumo = `${ler(l.celulas, 'nome')} · ${codigo} · ${nomeUnidade}`;
    if (!unidade || !r.success) {
      novaLinha(l.numero, erros, resumo, null);
      continue;
    }

    const { tags: nomesTags, ...dados } = r.data;
    const nomeSetor = ler(l.celulas, 'setor');
    let setorId: string | null = null;
    if (nomeSetor) {
      setorId = setorPorNome.get(chave(unidade.id, nomeSetor)) ?? null;
      if (!setorId) erros.push(`setor: "${nomeSetor}" não encontrado na unidade ${nomeUnidade}.`);
    }
    for (const campo of ['patrimonio', 'serial'] as const) {
      const v = dados[campo];
      if (!v) continue;
      // Case-sensitive in the database; compared case-insensitively here to be safe.
      const k = chave(unidade.clienteId, campo, v);
      if (vistos.has(k)) erros.push(`${campo}: repetido nesta planilha.`);
      vistos.add(k);
      if (valoresExistentes.has(k))
        erros.push(`${campo}: já existe uma máquina com este valor neste cliente.`);
    }
    novaLinha(l.numero, erros, resumo, {
      tipo,
      valores: {
        id: randomUUID(),
        clienteId: unidade.clienteId,
        unidadeId: unidade.id,
        setorId,
        ...dados,
      },
      tags: nomesTags,
    });
  }
  return resultado;
}

const LOTE = 500;

/** Writes the valid rows (already validated in the same transaction). */
export async function gravar(
  tx: Tx,
  tipo: TipoImportacao,
  linhas: LinhaValidada[],
): Promise<number> {
  const registros = linhas.flatMap((l) => (l.registro ? [l.registro] : []));
  for (let i = 0; i < registros.length; i += LOTE) {
    const lote = registros.slice(i, i + LOTE);
    if (tipo === 'clientes') {
      await tx.insert(clientes).values(lote.map((r) => r.valores as typeof clientes.$inferInsert));
    } else if (tipo === 'unidades') {
      await tx.insert(unidades).values(lote.map((r) => r.valores as typeof unidades.$inferInsert));
    } else if (tipo === 'setores') {
      await tx.insert(setores).values(lote.map((r) => r.valores as typeof setores.$inferInsert));
    } else {
      await tx.insert(maquinas).values(lote.map((r) => r.valores as typeof maquinas.$inferInsert));
    }
  }
  if (tipo === 'maquinas') await gravarTags(tx, registros);
  return registros.length;
}

async function gravarTags(tx: Tx, registros: Registro[]): Promise<void> {
  const porCliente = new Map<string, Set<string>>();
  for (const r of registros) {
    if (r.tipo !== 'maquinas' || !r.tags.length) continue;
    const clienteId = r.valores.clienteId;
    const set = porCliente.get(clienteId) ?? new Set<string>();
    for (const t of r.tags) set.add(t);
    porCliente.set(clienteId, set);
  }
  const idTag = new Map<string, string>();
  for (const [clienteId, nomes] of porCliente) {
    const existentes = await tx.select().from(tags).where(eq(tags.clienteId, clienteId));
    for (const t of existentes) idTag.set(chave(clienteId, t.nome), t.id);
    const novas = [...nomes].filter((n) => !idTag.has(chave(clienteId, n)));
    // Same name with different case in one file counts once.
    const unicas = novas.filter(
      (n, i) => novas.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === i,
    );
    if (unicas.length) {
      const criadas = await tx
        .insert(tags)
        .values(unicas.map((nome) => ({ clienteId, nome })))
        .returning();
      for (const t of criadas) idTag.set(chave(clienteId, t.nome), t.id);
    }
  }
  const vinculos: (typeof maquinaTags.$inferInsert)[] = [];
  for (const r of registros) {
    if (r.tipo !== 'maquinas' || !r.valores.id) continue;
    for (const t of r.tags) {
      const tagId = idTag.get(chave(r.valores.clienteId, t));
      if (tagId) vinculos.push({ maquinaId: r.valores.id, clienteId: r.valores.clienteId, tagId });
    }
  }
  for (let i = 0; i < vinculos.length; i += LOTE) {
    await tx
      .insert(maquinaTags)
      .values(vinculos.slice(i, i + LOTE))
      .onConflictDoNothing();
  }
}
