import { defineConfig } from 'drizzle-kit';

// Only used to generate SQL from src/db/schema.ts. Migrations are applied by src/db/migrar.ts.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
