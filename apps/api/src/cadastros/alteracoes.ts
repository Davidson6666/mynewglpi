import { CAMPOS_SEM_VALOR_NA_AUDITORIA, type Alteracao } from '@glpi/shared';

type Valor = string | number | boolean | null | string[];

const SEM_VALOR = new Set<string>(CAMPOS_SEM_VALOR_NA_AUDITORIA);

/** Turns any column value into an auditable value (dates as ISO text). */
function normalizar(v: unknown): Valor {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  return String(v);
}

function igual(a: Valor, b: Valor): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000');
  }
  return a === b;
}

/**
 * Builds auditoria.detalhes.alteracoes: only changed fields, with old and new values.
 * `mapa` maps API keys to database column names (the names stored in the audit).
 * AnyDesk ID and internal notes are recorded as `{ campo, alterado: true }` only.
 */
export function listarAlteracoes(
  antes: Record<string, unknown>,
  depois: Record<string, unknown>,
  mapa: Record<string, string>,
): Alteracao[] {
  const r: Alteracao[] = [];
  for (const [chave, coluna] of Object.entries(mapa)) {
    if (!(chave in depois)) continue;
    const a = normalizar(antes[chave]);
    const d = normalizar(depois[chave]);
    if (igual(a, d)) continue;
    r.push(
      SEM_VALOR.has(coluna)
        ? { campo: coluna, alterado: true }
        : { campo: coluna, antes: a, depois: d },
    );
  }
  return r;
}
