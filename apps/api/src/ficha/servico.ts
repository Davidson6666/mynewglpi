// The customer sheet (David, 2026-11-07; docs/superpowers/specs/2026-11-07-ficha-do-cliente-design.md): reading it as one document and
// saving it as one document. Passwords are encrypted here and handed to the database only through its functions; a reading never carries
// one. Items with an `id` are updated, without one created, and the ones left out are erased (their extra fields go with them).
import type {
  FichaAtivo,
  FichaCampoExtra,
  FichaCliente,
  FichaContato,
  FichaValidada,
  TipoAtivoFicha,
} from '@glpi/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../db/cliente.js';
import {
  clientes,
  fichaAtivos,
  fichaCamposExtras,
  fichaCliente,
  fichaContatos,
  setores as setoresTabela,
  unidades as unidadesTabela,
} from '../db/schema.js';
import { ErroHttp } from '../erros.js';
import { cifrar } from '../seguranca/tokens.js';

export interface PermissoesDaFicha {
  podeEditar: boolean;
  podeVerSenhas: boolean;
}

const MSG_LOCAL = 'A unidade ou o setor escolhido não é deste cliente.';

/** Every unit and sector named by an equipment belongs to this customer, and each sector is inside the unit named with it (400 otherwise). */
async function conferirOLocalDosEquipamentos(
  tx: Tx,
  clienteId: string,
  ativos: FichaValidada['ativos'],
): Promise<void> {
  const unidadesPedidas = new Set(ativos.flatMap((a) => (a.unidadeId ? [a.unidadeId] : [])));
  const setoresPedidos = new Set(ativos.flatMap((a) => (a.setorId ? [a.setorId] : [])));
  // A sector sent without a unit (a keep of the unit) is refused: the sheet always sends both.
  if (ativos.some((a) => a.setorId && !a.unidadeId)) throw new ErroHttp(400, MSG_LOCAL);
  if (unidadesPedidas.size === 0 && setoresPedidos.size === 0) return;
  const unidades = new Set(
    unidadesPedidas.size === 0
      ? []
      : (
          await tx
            .select({ id: unidadesTabela.id })
            .from(unidadesTabela)
            .where(
              and(
                eq(unidadesTabela.clienteId, clienteId),
                inArray(unidadesTabela.id, [...unidadesPedidas]),
              ),
            )
        ).map((u) => u.id),
  );
  const setores = new Map(
    setoresPedidos.size === 0
      ? []
      : (
          await tx
            .select({ id: setoresTabela.id, unidadeId: setoresTabela.unidadeId })
            .from(setoresTabela)
            .where(
              and(
                eq(setoresTabela.clienteId, clienteId),
                inArray(setoresTabela.id, [...setoresPedidos]),
              ),
            )
        ).map((s) => [s.id, s.unidadeId] as const),
  );
  for (const a of ativos) {
    if (a.unidadeId && !unidades.has(a.unidadeId)) throw new ErroHttp(400, MSG_LOCAL);
    if (a.setorId && setores.get(a.setorId) !== a.unidadeId) throw new ErroHttp(400, MSG_LOCAL);
  }
}

/** The first (and only) row of an INSERT ... RETURNING, or a failure when the database gave none. */
function unica<T>(linhas: (T | undefined)[]): T {
  const l = linhas[0];
  if (l === undefined) throw new Error('the database returned no row');
  return l;
}

const MSG_CONFLITO =
  'A ficha mudou desde que você a abriu. Recarregue a página e refaça a alteração.';
const MSG_ITEM_ALHEIO = 'Um item da ficha não existe mais. Recarregue a página e tente de novo.';

/** The sheet of a customer as the screen needs it, or null when the person does not see the customer. Never carries a password. */
export async function lerFicha(
  tx: Tx,
  clienteId: string,
  p: PermissoesDaFicha,
): Promise<FichaCliente | null> {
  const [c] = await tx
    .select({
      razaoSocial: clientes.razaoSocial,
      nomeFantasia: clientes.nomeFantasia,
      cnpj: clientes.cnpj,
      endereco: clientes.endereco,
    })
    .from(clientes)
    .where(eq(clientes.id, clienteId));
  if (!c) return null;
  const [f] = await tx.select().from(fichaCliente).where(eq(fichaCliente.clienteId, clienteId));
  const contatos = await tx
    .select()
    .from(fichaContatos)
    .where(eq(fichaContatos.clienteId, clienteId))
    .orderBy(asc(fichaContatos.posicao));
  // Explicit columns: the encrypted ones are not selectable by the application role.
  const ativos = await tx
    .select({
      id: fichaAtivos.id,
      tipo: fichaAtivos.tipo,
      nome: fichaAtivos.nome,
      marcaModelo: fichaAtivos.marcaModelo,
      ipAcesso: fichaAtivos.ipAcesso,
      usuario: fichaAtivos.usuario,
      temSenha: fichaAtivos.temSenha,
      observacoes: fichaAtivos.observacoes,
      unidadeId: fichaAtivos.unidadeId,
      setorId: fichaAtivos.setorId,
    })
    .from(fichaAtivos)
    .where(eq(fichaAtivos.clienteId, clienteId))
    .orderBy(asc(fichaAtivos.posicao));
  const extras = await tx
    .select({
      id: fichaCamposExtras.id,
      escopo: fichaCamposExtras.escopo,
      contatoId: fichaCamposExtras.contatoId,
      ativoId: fichaCamposExtras.ativoId,
      rotulo: fichaCamposExtras.rotulo,
      secreto: fichaCamposExtras.secreto,
      valor: fichaCamposExtras.valor,
      temValor: fichaCamposExtras.temValor,
    })
    .from(fichaCamposExtras)
    .where(eq(fichaCamposExtras.clienteId, clienteId))
    .orderBy(asc(fichaCamposExtras.posicao));

  const doDono = (escopo: string, dono: string | null): FichaCampoExtra[] =>
    extras
      .filter(
        (e) => e.escopo === escopo && (escopo === 'geral' || (e.contatoId ?? e.ativoId) === dono),
      )
      .map((e) => ({
        id: e.id,
        rotulo: e.rotulo,
        secreto: e.secreto,
        valor: e.secreto ? null : (e.valor ?? ''),
        temValor: e.temValor,
      }));

  return {
    atualizadoEm: f ? f.atualizadoEm.toISOString() : null,
    cadastro: c,
    geral: {
      inscricaoEstadual: f?.inscricaoEstadual ?? null,
      telefonePrincipal: f?.telefonePrincipal ?? null,
      horarioFuncionamento: f?.horarioFuncionamento ?? null,
      dataCadastro: f?.dataCadastro ?? null,
      tecnicoResponsavel: f?.tecnicoResponsavel ?? null,
    },
    contatos: contatos.map((x): FichaContato => ({
      id: x.id,
      funcao: x.funcao,
      nome: x.nome,
      email: x.email,
      telefone: x.telefone,
      extras: doDono('contato', x.id),
    })),
    ativos: ativos.map((x): FichaAtivo => ({
      id: x.id,
      tipo: x.tipo as TipoAtivoFicha,
      nome: x.nome,
      marcaModelo: x.marcaModelo,
      ipAcesso: x.ipAcesso,
      usuario: x.usuario,
      temSenha: x.temSenha,
      observacoes: x.observacoes,
      unidadeId: x.unidadeId,
      setorId: x.setorId,
      extras: doDono('ativo', x.id),
    })),
    extras: doDono('geral', null),
    podeVerSenhas: p.podeVerSenhas,
    podeEditar: p.podeEditar,
  };
}

interface ExtraDesejado {
  id?: string | undefined;
  rotulo: string;
  secreto: boolean;
  valor?: string | null | undefined;
  escopo: 'geral' | 'contato' | 'ativo';
  contatoId: string | null;
  ativoId: string | null;
  posicao: number;
}

/** The parts of the sheet that changed, by name (never a value). `senhas` when a password was set or erased. */
function partesAlteradas(
  antes: FichaCliente,
  depois: FichaCliente,
  mexeuEmSenha: boolean,
): string[] {
  const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const partes: string[] = [];
  if (!igual(antes.geral, depois.geral)) partes.push('geral');
  if (!igual(antes.contatos, depois.contatos)) partes.push('contatos');
  if (!igual(antes.ativos, depois.ativos)) partes.push('ativos');
  if (!igual(antes.extras, depois.extras)) partes.push('campos_extras');
  if (mexeuEmSenha) partes.push('senhas');
  return partes;
}

/**
 * Saves the whole document. Returns the parts that changed (empty when nothing did). Refused (409) when someone saved after the reading
 * this edit started from; passwords need the permission (403) and the key (503). All or nothing: any refusal rolls the transaction back.
 */
export async function gravarFicha(
  tx: Tx,
  clienteId: string,
  doc: FichaValidada,
  quem: { id: string } & PermissoesDaFicha,
  chave: string | null,
): Promise<string[]> {
  // ---- The passwords: who may, and with what key, before anything is written ----
  const todosExtras = [
    ...doc.extras,
    ...doc.contatos.flatMap((c) => c.extras),
    ...doc.ativos.flatMap((a) => a.extras),
  ];
  const mexeEmSenha =
    doc.ativos.some((a) => a.senha !== undefined) ||
    todosExtras.some((e) => e.secreto && e.valor !== undefined);
  if (mexeEmSenha) {
    if (!quem.podeVerSenhas) {
      throw new ErroHttp(403, 'Só quem pode ver as senhas pode guardá-las ou apagá-las.');
    }
    if (!chave) {
      throw new ErroHttp(503, 'O cofre de senhas não está configurado neste ambiente.');
    }
  }
  const protegido = (texto: string | null): string | null =>
    texto === null || !chave ? null : cifrar(texto, chave);
  const definirSenha = async (alvo: 'ativo' | 'extra', id: string, texto: string | null) => {
    await tx.execute(sql`select ficha_senha_definir(${alvo}, ${id}::uuid, ${protegido(texto)})`);
  };

  const antes = await lerFicha(tx, clienteId, quem);
  if (!antes) throw new ErroHttp(404, 'Cliente não encontrado.');

  // ---- Optimistic lock ----
  const [atual] = await tx
    .select({ atualizadoEm: fichaCliente.atualizadoEm })
    .from(fichaCliente)
    .where(eq(fichaCliente.clienteId, clienteId))
    .for('update');
  const agoraMs = sql`date_trunc('milliseconds', clock_timestamp())`;
  const geral = {
    inscricaoEstadual: doc.geral.inscricaoEstadual,
    telefonePrincipal: doc.geral.telefonePrincipal,
    horarioFuncionamento: doc.geral.horarioFuncionamento,
    dataCadastro: doc.geral.dataCadastro,
    tecnicoResponsavel: doc.geral.tecnicoResponsavel,
  };
  if (atual) {
    if (
      !doc.atualizadoEm ||
      atual.atualizadoEm.getTime() !== new Date(doc.atualizadoEm).getTime()
    ) {
      throw new ErroHttp(409, MSG_CONFLITO);
    }
    await tx
      .update(fichaCliente)
      .set({ ...geral, atualizadoEm: agoraMs, atualizadoPorId: quem.id })
      .where(eq(fichaCliente.clienteId, clienteId));
  } else {
    if (doc.atualizadoEm) throw new ErroHttp(409, MSG_CONFLITO);
    const criada = await tx
      .insert(fichaCliente)
      .values({ clienteId, ...geral, atualizadoEm: agoraMs, atualizadoPorId: quem.id })
      .onConflictDoNothing()
      .returning({ clienteId: fichaCliente.clienteId });
    // Someone else made the first save at the same moment.
    if (criada.length === 0) throw new ErroHttp(409, MSG_CONFLITO);
  }

  // ---- The place of the equipment: a unit and a sector of THIS customer, the sector inside that unit ----
  await conferirOLocalDosEquipamentos(tx, clienteId, doc.ativos);

  // ---- Contacts ----
  const contatosAtuais = new Set(
    (
      await tx
        .select({ id: fichaContatos.id })
        .from(fichaContatos)
        .where(eq(fichaContatos.clienteId, clienteId))
    ).map((x) => x.id),
  );
  if (doc.contatos.some((c) => c.id && !contatosAtuais.has(c.id))) {
    throw new ErroHttp(400, MSG_ITEM_ALHEIO);
  }
  const contatosFicam = new Set(doc.contatos.flatMap((c) => (c.id ? [c.id] : [])));
  const contatosSaem = [...contatosAtuais].filter((id) => !contatosFicam.has(id));
  if (contatosSaem.length > 0) {
    await tx.delete(fichaContatos).where(inArray(fichaContatos.id, contatosSaem));
  }
  const contatoIds: string[] = [];
  for (const [posicao, c] of doc.contatos.entries()) {
    const campos = {
      funcao: c.funcao,
      nome: c.nome,
      email: c.email,
      telefone: c.telefone,
      posicao,
    };
    if (c.id) {
      await tx.update(fichaContatos).set(campos).where(eq(fichaContatos.id, c.id));
      contatoIds.push(c.id);
    } else {
      const novo = unica(
        await tx
          .insert(fichaContatos)
          .values({ clienteId, ...campos })
          .returning({ id: fichaContatos.id }),
      );
      contatoIds.push(novo.id);
    }
  }

  // ---- Assets (and their passwords) ----
  const ativosAtuais = new Set(
    (
      await tx
        .select({ id: fichaAtivos.id })
        .from(fichaAtivos)
        .where(eq(fichaAtivos.clienteId, clienteId))
    ).map((x) => x.id),
  );
  if (doc.ativos.some((a) => a.id && !ativosAtuais.has(a.id))) {
    throw new ErroHttp(400, MSG_ITEM_ALHEIO);
  }
  const ativosFicam = new Set(doc.ativos.flatMap((a) => (a.id ? [a.id] : [])));
  const ativosSaem = [...ativosAtuais].filter((id) => !ativosFicam.has(id));
  if (ativosSaem.length > 0) {
    await tx.delete(fichaAtivos).where(inArray(fichaAtivos.id, ativosSaem));
  }
  const ativoIds: string[] = [];
  for (const [posicao, a] of doc.ativos.entries()) {
    const campos = {
      tipo: a.tipo,
      nome: a.nome,
      marcaModelo: a.marcaModelo,
      ipAcesso: a.ipAcesso,
      usuario: a.usuario,
      observacoes: a.observacoes,
      posicao,
      // The place (2026-11-14): absent keeps it. Saying a unit without a sector makes the sector go: the old one would not belong to it.
      ...(a.unidadeId !== undefined ? { unidadeId: a.unidadeId, setorId: a.setorId ?? null } : {}),
      ...(a.unidadeId === undefined && a.setorId !== undefined ? { setorId: a.setorId } : {}),
    };
    let id: string;
    if (a.id) {
      await tx.update(fichaAtivos).set(campos).where(eq(fichaAtivos.id, a.id));
      id = a.id;
    } else {
      const novo = unica(
        await tx
          .insert(fichaAtivos)
          .values({ clienteId, ...campos })
          .returning({ id: fichaAtivos.id }),
      );
      id = novo.id;
    }
    ativoIds.push(id);
    if (a.senha !== undefined) await definirSenha('ativo', id, a.senha);
  }

  // ---- Extra fields (of the sheet, of each contact and of each asset) ----
  const desejados: ExtraDesejado[] = [];
  const empurrar = (
    lista: typeof doc.extras,
    escopo: ExtraDesejado['escopo'],
    contatoId: string | null,
    ativoId: string | null,
  ) => {
    for (const e of lista)
      desejados.push({ ...e, escopo, contatoId, ativoId, posicao: desejados.length });
  };
  empurrar(doc.extras, 'geral', null, null);
  for (const [i, c] of doc.contatos.entries())
    empurrar(c.extras, 'contato', unica([contatoIds[i]]), null);
  for (const [i, a] of doc.ativos.entries())
    empurrar(a.extras, 'ativo', null, unica([ativoIds[i]]));

  const extrasAtuais = await tx
    .select({
      id: fichaCamposExtras.id,
      escopo: fichaCamposExtras.escopo,
      contatoId: fichaCamposExtras.contatoId,
      ativoId: fichaCamposExtras.ativoId,
      secreto: fichaCamposExtras.secreto,
    })
    .from(fichaCamposExtras)
    .where(eq(fichaCamposExtras.clienteId, clienteId));
  const porId = new Map(extrasAtuais.map((x) => [x.id, x]));
  const idsQueFicam = new Set<string>();
  for (const e of desejados) {
    if (!e.id) continue;
    const x = porId.get(e.id);
    // An extra field that exists in this sheet and still belongs to the same owner.
    if (!x) throw new ErroHttp(400, MSG_ITEM_ALHEIO);
    if (x.escopo !== e.escopo || x.contatoId !== e.contatoId || x.ativoId !== e.ativoId) {
      throw new ErroHttp(400, MSG_ITEM_ALHEIO);
    }
    // A field that turns secret (or stops being) is made again: the old row is erased, so no old value stays behind.
    if (x.secreto === e.secreto) idsQueFicam.add(e.id);
  }
  const extrasSaem = extrasAtuais.map((x) => x.id).filter((id) => !idsQueFicam.has(id));
  if (extrasSaem.length > 0) {
    await tx.delete(fichaCamposExtras).where(inArray(fichaCamposExtras.id, extrasSaem));
  }
  for (const e of desejados) {
    if (e.id && idsQueFicam.has(e.id)) {
      await tx
        .update(fichaCamposExtras)
        .set(
          e.secreto
            ? { rotulo: e.rotulo, posicao: e.posicao }
            : { rotulo: e.rotulo, valor: e.valor ?? '', posicao: e.posicao },
        )
        .where(eq(fichaCamposExtras.id, e.id));
      if (e.secreto && e.valor !== undefined) await definirSenha('extra', e.id, e.valor);
    } else {
      const novo = unica(
        await tx
          .insert(fichaCamposExtras)
          .values({
            clienteId,
            escopo: e.escopo,
            contatoId: e.contatoId,
            ativoId: e.ativoId,
            rotulo: e.rotulo,
            secreto: e.secreto,
            valor: e.secreto ? null : (e.valor ?? ''),
            posicao: e.posicao,
          })
          .returning({ id: fichaCamposExtras.id }),
      );
      if (e.secreto && typeof e.valor === 'string') await definirSenha('extra', novo.id, e.valor);
    }
  }

  const depois = await lerFicha(tx, clienteId, quem);
  if (!depois) throw new ErroHttp(404, 'Cliente não encontrado.');
  return partesAlteradas(antes, depois, mexeEmSenha);
}
