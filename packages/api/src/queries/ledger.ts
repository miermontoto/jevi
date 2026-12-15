// el ledger de borrados frente a otra base, para re-aplicarlo tras restaurar un backup: leer el de una base (la de antes
// de restaurar, un backup más nuevo ya descifrado o la propia restaurada antes de migrarla) de solo lectura con su id
// de instalación y el último id de titular que repartió, saber si un borrado ya está en esta, apuntarlo, adoptar el id
// de instalación y que esta no vuelva a repartir un id que la otra ya usó
import Database from 'better-sqlite3';
import { and, asc, eq, getTableName, lt, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { DeletionScope } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { appMeta, deletionLedger, users } from '../db/schema.js';
import { INSTANCE_ID_KEY } from '../constants.js';

const USERS_SEQUENCE = 'users';
const NO_USERS = 0;

export interface LedgerEntry {
  subject: string;
  scope: DeletionScope;
  at: Date;
}

// un titular por su id y su sub de oidc: el mismo en dos bases solo si las dos son de la misma instalación
export interface LedgerUser {
  id: number;
  sub: string;
}

export interface LedgerFile {
  path: string;
  // null: una base de antes de app_meta
  instanceId: string | null;
  entries: LedgerEntry[];
  users: LedgerUser[];
  lastUserId: number;
}

/** el ledger de la base en `path` (en orden), su id de instalación, sus titulares y el último id de users que repartió;
 *  nunca la escribe ni la migra */
export function readLedgerFile(path: string): LedgerFile {
  const sqlite = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const db = drizzle(sqlite);
    const stamped = db.get(sql`select 1 from sqlite_master where type = 'table' and name = ${getTableName(appMeta)}`) !== undefined;
    return {
      path,
      instanceId: stamped ? (db.select({ value: appMeta.value }).from(appMeta).where(eq(appMeta.key, INSTANCE_ID_KEY)).get()?.value ?? null) : null,
      entries: db
        .select({ subject: deletionLedger.subject, scope: deletionLedger.scope, at: deletionLedger.at })
        .from(deletionLedger)
        .orderBy(asc(deletionLedger.at), asc(deletionLedger.id))
        .all(),
      users: db.select({ id: users.id, sub: users.oidcSub }).from(users).all(),
      lastUserId: db.get<{ seq: number } | undefined>(sql`select seq from sqlite_sequence where name = ${USERS_SEQUENCE}`)?.seq ?? NO_USERS,
    };
  } finally {
    sqlite.close();
  }
}

export const hasLedgerEntry = ({ subject, scope, at }: LedgerEntry): boolean =>
  getDb()
    .select({ id: deletionLedger.id })
    .from(deletionLedger)
    .where(and(eq(deletionLedger.subject, subject), eq(deletionLedger.scope, scope), eq(deletionLedger.at, at)))
    .get() !== undefined;

export const insertLedgerEntry = (entry: LedgerEntry): void => {
  getDb().insert(deletionLedger).values(entry).onConflictDoNothing().run();
};

// retención: los apuntes de antes de `before`
export const pruneDeletionLedger = (before: Date): number => getDb().delete(deletionLedger).where(lt(deletionLedger.at, before)).run().changes;

// una base restaurada de antes de app_meta recibe al migrarse un id nuevo: toma el de la instalación de la que viene
export const setInstanceId = (instanceId: string): void => {
  getDb().insert(appMeta).values({ key: INSTANCE_ID_KEY, value: instanceId }).onConflictDoUpdate({ target: appMeta.key, set: { value: instanceId } }).run();
};

/** el siguiente titular de esta base tendrá un id mayor que `lastUserId`: tras restaurar, un id de los que repartió la
 *  base perdida (y que su ledger nombra) nunca se da a otra persona */
export const reserveUserIds = (lastUserId: number): void => {
  getDb().transaction((tx) => {
    tx.run(sql`update sqlite_sequence set seq = max(seq, ${lastUserId}) where name = ${USERS_SEQUENCE}`);
    tx.run(sql`insert into sqlite_sequence (name, seq) select ${USERS_SEQUENCE}, ${lastUserId} where not exists (select 1 from sqlite_sequence where name = ${USERS_SEQUENCE})`);
  });
};
