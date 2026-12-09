import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './packages/api/src/db/schema.ts',
  out: './packages/api/src/db/migrations',
  dialect: 'sqlite',
  // misma ruta que DATABASE_PATH en dev (relativa al cwd de la api)
  dbCredentials: { url: './packages/api/data/jevi.db' },
  verbose: true,
  strict: true,
});
