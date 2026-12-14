// conexión sqlite de jevi sobre la factoría de @platform/db (wal, pragmas, migraciones al abrir). perezosa:
// se abre en el primer getDb(), después de que index.ts cargue el .env
import { createSqliteDb, type SqliteDbHandle } from '@platform/db';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.js';
import { DB_DEFAULT_PATH } from '../constants.js';
import { closeFoodsDb } from './foods.js';

const here = dirname(fileURLToPath(import.meta.url));
let handle: SqliteDbHandle<typeof schema> | null = null;

export function getDb() {
  handle ??= createSqliteDb({
    schema,
    defaultPath: DB_DEFAULT_PATH,
    // dev: src/db/migrations; prod: dist/db/migrations junto al bundle
    migrationsCandidates: [resolve(here, 'migrations'), resolve(here, 'db/migrations')],
  });
  return handle.db;
}

export function closeDb(): void {
  handle?.close();
  handle = null;
  closeFoodsDb();
}
