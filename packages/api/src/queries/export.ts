// la exportación del titular (rgpd arts. 15 y 20): cada tabla suya por páginas de rowid, filtrada por su columna de
// titular, con los nombres sql de sus columnas y sin las credenciales de EXPORT_OMIT. las tablas de oauth (hashes de
// credenciales de los daemons) no salen. account-export.test.ts exige que toda tabla del titular esté aquí o excluida
// con su porqué, y que ninguna columna con pinta de secreto salga sin decidirlo
import { and, asc, eq, getTableColumns, gt, sql } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { getDb } from '../db/connection.js';
import {
  agentFoodRef,
  agentOptIn,
  agentReply,
  auditLog,
  authSession,
  consents,
  dayLog,
  hevyConnection,
  hevyRoutine,
  hevyStaleWeek,
  hevyTemplate,
  hevyWorkout,
  meal,
  mealEstimate,
  mealItem,
  mealPhoto,
  offSeen,
  recipe,
  recipeItem,
  rhEvent,
  rhMessage,
  rhQuestion,
  rhRun,
  rhRunner,
  rhSegment,
  routineProposal,
  runnerNotice,
  savedMeal,
  savedMealItem,
  userFood,
  userGoal,
  users,
  weeklyEvaluation,
  weeklyProposal,
  weightEntry,
} from '../db/schema.js';

const OWNER_COLUMN = 'user_id';
// el texto json que guarda una columna *_json sale como json, no como cadena
const JSON_COLUMN_SUFFIX = '_json';
const ROWID = sql<number>`rowid`;
const ROWID_KEY = '__rowid';

export const EXPORT_TABLES = {
  users,
  authSession,
  consents,
  auditLog,
  hevyConnection,
  hevyWorkout,
  hevyRoutine,
  hevyTemplate,
  hevyStaleWeek,
  weightEntry,
  userFood,
  meal,
  mealItem,
  dayLog,
  recipe,
  recipeItem,
  savedMeal,
  savedMealItem,
  offSeen,
  mealEstimate,
  agentFoodRef,
  agentReply,
  mealPhoto,
  runnerNotice,
  userGoal,
  agentOptIn,
  weeklyEvaluation,
  weeklyProposal,
  routineProposal,
  rhRun,
  rhRunner,
  rhQuestion,
  rhSegment,
  rhEvent,
  rhMessage,
} as const satisfies Record<string, SQLiteTable>;
export type ExportTable = keyof typeof EXPORT_TABLES;

// credenciales que nunca salen: el token de la sesión y los tokens de hevy sellados
export const EXPORT_OMIT: Readonly<Partial<Record<ExportTable, readonly string[]>>> = { authSession: ['token'], hevyConnection: ['accessEnc', 'refreshEnc'] };

export interface ExportPage {
  rows: Record<string, unknown>[];
  // el rowid de la última fila: la siguiente página empieza tras él
  last: number | null;
}

/** hasta `limit` filas del titular en `name` tras el rowid `after`, con los nombres sql de sus columnas */
export function exportPage(userId: number, name: ExportTable, after: number, limit: number): ExportPage {
  const table: SQLiteTable = EXPORT_TABLES[name];
  const all = Object.entries(getTableColumns(table)) as [string, SQLiteColumn][];
  const owner = table === users ? users.id : all.find(([, column]) => column.name === OWNER_COLUMN)![1];
  const omitted = new Set(EXPORT_OMIT[name]);
  const columns = all.filter(([key]) => !omitted.has(key));
  const rows = getDb()
    .select({ ...Object.fromEntries(columns), [ROWID_KEY]: ROWID })
    .from(table)
    .where(and(eq(owner, userId), gt(ROWID, after)))
    .orderBy(asc(ROWID))
    .limit(limit)
    .all() as Record<string, unknown>[];
  return {
    rows: rows.map((row) =>
      Object.fromEntries(
        columns.map(([key, column]) => {
          const value = row[key];
          return [column.name, column.name.endsWith(JSON_COLUMN_SUFFIX) && typeof value === 'string' ? JSON.parse(value) : value];
        }),
      ),
    ),
    last: rows.length ? (rows.at(-1)![ROWID_KEY] as number) : null,
  };
}
