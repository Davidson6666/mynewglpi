import { DEFINICAO_PERFIS, PERFIS, PERMISSOES } from '@glpi/shared';
import { eq, notInArray } from 'drizzle-orm';
import type { Db } from './cliente.js';
import { perfilPermissoes, perfis, permissoes } from './schema.js';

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
}
