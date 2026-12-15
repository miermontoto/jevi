// las tablas del esquema para los trinquetes de la purga, la exportación y el borrado de la cuenta: cada una una vez,
// con su export de primer nivel (las de un objeto de tablas, oauthTables y rhTables, se aplanan y, si además se
// exportan sueltas, cuentan por ese nombre), y las de un titular: users, las que llevan user_id y, hasta el punto fijo,
// las que cuelgan por fk de una de ellas
import { count, eq, getTableColumns, is } from 'drizzle-orm';
import { getTableConfig, SQLiteTable, type SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { getDb } from '../db/connection.js';
import * as schema from '../db/schema.js';

export const OWNER_TABLE = 'users';
export const OWNER_COLUMN = 'user_id';

export function schemaTables(): Map<SQLiteTable, string> {
  const found = new Map<SQLiteTable, string>();
  const entries = Object.entries(schema as Record<string, unknown>);
  entries.filter((entry): entry is [string, SQLiteTable] => is(entry[1], SQLiteTable)).forEach(([name, table]) => found.set(table, name));
  entries
    .filter(([, value]) => value !== null && typeof value === 'object' && !is(value, SQLiteTable))
    .flatMap(([group, value]) => Object.entries(value as Record<string, unknown>).map(([key, table]): [string, unknown] => [`${group}.${key}`, table]))
    .filter((entry): entry is [string, SQLiteTable] => is(entry[1], SQLiteTable) && !found.has(entry[1] as SQLiteTable))
    .forEach(([name, table]) => found.set(table, name));
  return found;
}

export const hasOwnerColumn = (table: SQLiteTable): boolean => Object.values(getTableColumns(table)).some((column) => column.name === OWNER_COLUMN);

/** las tablas de un titular por su nombre en el esquema */
export function userTables(tables = schemaTables()): Map<string, SQLiteTable> {
  const owned = new Map([...tables].filter(([table, name]) => name === OWNER_TABLE || hasOwnerColumn(table)).map(([table, name]) => [name, table]));
  let grew = true;
  while (grew) {
    const next = [...tables].filter(([table, name]) => !owned.has(name) && getTableConfig(table).foreignKeys.some((fk) => owned.has(tables.get(fk.reference().foreignTable) ?? '')));
    next.forEach(([table, name]) => owned.set(name, table));
    grew = next.length > 0;
  }
  return owned;
}

/** la columna que ata cada tabla al titular: users.id o su user_id (las que cuelgan de un padre no tienen) */
export const ownerColumn = (name: string, table: SQLiteTable): SQLiteColumn | undefined =>
  name === OWNER_TABLE ? schema.users.id : Object.values(getTableColumns(table)).find((column) => column.name === OWNER_COLUMN);

/** filas de `userId` en cada tabla del titular, por su nombre */
export const rowsByTable = (userId: number): Record<string, number> =>
  Object.fromEntries([...userTables()].map(([name, table]) => [name, getDb().select({ n: count() }).from(table).where(eq(ownerColumn(name, table)!, userId)).get()!.n]));
