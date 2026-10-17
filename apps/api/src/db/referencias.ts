import {
  DEFINICAO_PERFIS,
  HORARIOS_PADRAO,
  PERFIS,
  PERMISSOES,
  CATEGORIAS_PADRAO,
  SLA_PADRAO,
  URGENCIAS,
  feriadosNacionais,
} from '@glpi/shared';
import { and, eq, gte, isNull, lte, notInArray, sql } from 'drizzle-orm';
import type { Db } from './cliente.js';
import {
  categorias,
  feriados,
  horariosExpediente,
  perfilPermissoes,
  perfis,
  permissoes,
  politicasSla,
} from './schema.js';

/**
 * Versioned seed of permissions and profiles. The source of truth is @glpi/shared, so the
 * seed is versioned with the code. Idempotent; runs after every migration (as glpi_owner).
 */
export async function sincronizarReferencias(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(permissoes)
      .values(PERMISSOES.map((codigo) => ({ codigo })))
      .onConflictDoNothing();

    const extras = await tx
      .select({ codigo: permissoes.codigo })
      .from(permissoes)
      .where(notInArray(permissoes.codigo, [...PERMISSOES]));
    if (extras.length > 0) {
      // Not deleted automatically: removing a permission is a deliberate migration.
      console.warn(`Permissions in DB but not in code: ${extras.map((e) => e.codigo).join(', ')}`);
    }

    const idPermissao = new Map(
      (await tx.select().from(permissoes)).map((p) => [p.codigo, p.id] as const),
    );

    for (const codigo of PERFIS) {
      const def = DEFINICAO_PERFIS[codigo];
      const [perfil] = await tx
        .insert(perfis)
        .values({ codigo, nome: def.nome })
        .onConflictDoUpdate({ target: perfis.codigo, set: { nome: def.nome } })
        .returning();
      if (!perfil) throw new Error(`Failed to upsert profile ${codigo}`);

      await tx.delete(perfilPermissoes).where(eq(perfilPermissoes.perfilId, perfil.id));
      await tx.insert(perfilPermissoes).values(
        def.permissoes.map((p) => {
          const permissaoId = idPermissao.get(p);
          if (!permissaoId) throw new Error(`Unknown permission ${p}`);
          return { perfilId: perfil.id, permissaoId };
        }),
      );
    }
  });
  await sincronizarExpediente(db);
  await sincronizarCategorias(db);
}

/** Global ticket categories of the portal form. Inserts only what is missing. */
export async function sincronizarCategorias(db: Db): Promise<void> {
  for (const nome of CATEGORIAS_PADRAO) {
    const [existe] = await db
      .select({ id: categorias.id })
      .from(categorias)
      .where(and(isNull(categorias.clienteId), eq(categorias.nome, nome)));
    if (!existe) await db.insert(categorias).values({ nome });
  }
}

/** Years of national holidays loaded ahead. */
const ANOS_DE_FERIADOS = 5;

/**
 * Stage 3 configuration seed. Inserts only what is missing, so changes made on screen
 * (holidays removed, hours or SLA edited) are never overwritten.
 */
export async function sincronizarExpediente(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    for (const u of URGENCIAS) {
      const [existe] = await tx
        .select({ id: politicasSla.id })
        .from(politicasSla)
        .where(and(isNull(politicasSla.clienteId), eq(politicasSla.urgencia, u)));
      if (existe) continue;
      const p = SLA_PADRAO[u];
      await tx.insert(politicasSla).values({
        urgencia: u,
        prazoRespostaMin: p.respostaMin,
        prazoResolucaoMin: p.resolucaoMin,
        resolucaoContagem: p.contagem,
        alertaPercentual: p.alertaPercentual,
        escalarSemResponsavelMin: p.escalarSemResponsavelMin,
      });
    }

    const [horarios] = await tx.select({ n: sql<number>`count(*)::int` }).from(horariosExpediente);
    if ((horarios?.n ?? 0) === 0) await tx.insert(horariosExpediente).values(HORARIOS_PADRAO);

    const anoAtual = new Date().getUTCFullYear();
    for (let ano = anoAtual; ano < anoAtual + ANOS_DE_FERIADOS; ano++) {
      const [noAno] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(feriados)
        .where(and(gte(feriados.data, `${ano}-01-01`), lte(feriados.data, `${ano}-12-31`)));
      if ((noAno?.n ?? 0) > 0) continue;
      await tx.insert(feriados).values(
        feriadosNacionais(ano).map((f) => ({
          data: f.data,
          descricao: f.descricao,
          tipo: f.tipo,
        })),
      );
    }
  });
}
