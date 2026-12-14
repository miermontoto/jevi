// foods.sqlite (pnpm foods:build): conexión aparte y de solo lectura, que sqlite hace cumplir (SQLITE_OPEN_READONLY).
// no va con ATTACH: better-sqlite3 se compila con SQLITE_USE_URI=0, así que un attach con ?mode=ro no abre y uno
// sin uri sería de escritura. perezosa como getDb; si falta el fichero o es de otro esquema, la búsqueda sigue sin
// los nacionales (nunca tumba el arranque)
import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createLogger } from '@platform/observability';
import { FOODS_SCHEMA_VERSION, META_SCHEMA_VERSION } from '@jevi/foods/schema';
import { config } from '../config.js';

const log = createLogger('foods');
let foods: Database.Database | null | undefined;

function open(): Database.Database | null {
  const path = resolve(process.cwd(), config.foodsDbPath);
  if (!existsSync(path)) {
    log.warn(`sin base de alimentos en ${path}: la búsqueda va sin ciqual ni usda (pnpm foods:build)`);
    return null;
  }
  const db = new Database(path, { readonly: true, fileMustExist: true });
  const version = db.prepare<[string], { value: string }>('select value from meta where key = ?').get(META_SCHEMA_VERSION)?.value;
  if (version !== FOODS_SCHEMA_VERSION) {
    log.error(`base de alimentos en ${path} con esquema ${version ?? '?'} (se espera ${FOODS_SCHEMA_VERSION}): sin ciqual ni usda`);
    db.close();
    return null;
  }
  log.info(`base de alimentos de solo lectura en ${path}`);
  return db;
}

export function getFoodsDb(): Database.Database | null {
  if (foods === undefined) foods = open();
  return foods;
}

export function closeFoodsDb(): void {
  foods?.close();
  foods = undefined;
}
