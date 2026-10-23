// What the global setup hands to the tests (vitest "provide" / "inject").
declare module 'vitest' {
  export interface ProvidedContext {
    /** The value the migrations leave in ambiente_do_banco, read BEFORE the setup marks the database as a test one. */
    ambientePadraoDaMigracao: string;
  }
}
export {};
