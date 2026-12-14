// conexión sqlite de jevi sobre la factoría de @platform/db (wal, pragmas, migraciones al abrir) más las claves que
// una migración no sabe calcular (name-keys.ts). perezosa: se abre en el primer getDb(), después de que index.ts
// cargue el .env
import { createSqliteDb, type SqliteDbHandle } from '@platform/db';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.js';
import { DB_DEFAULT_PATH } from '../constants.js';
import { closeFoodsDb } from './foods.js';
import { backfillNameKeys } from './name-keys.js';

const here = dirname(fileURLToPath(import.meta.url));
let handle: SqliteDbHandle<typeof schema> | null = null;

function open(): SqliteDbHandle<typeof schema> {
  if (handle) return handle;
  handle = createSqliteDb({
    schema,
    defaultPath: DB_DEFAULT_PATH,
    // dev: src/db/migrations; prod: dist/db/migrations junto al bundle
    migrationsCandidates: [resolve(here, 'migrations'), resolve(here, 'db/migrations')],
  });
  backfillNameKeys(handle.db);
  return handle;
}

export const getDb = () => open().db;
// el better-sqlite3 de debajo, para lo que drizzle no cubre (la copia en línea de los backups)
export const getSqlite = (): SqliteDbHandle<typeof schema>['sqlite'] => open().sqlite;

export function closeDb(): void {
  handle?.close();
  handle = null;
  closeFoodsDb();
}
