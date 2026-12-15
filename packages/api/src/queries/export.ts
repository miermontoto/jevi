// la exportación del titular (rgpd arts. 15 y 20): cada tabla suya por páginas en el orden de un índice que empieza por
// su titular (EXPORT_KEYS más el rowid que cierra todo índice), así cada página es un rango del índice sin ordenar de
// nuevo; rh_run_event y rh_run_message (del kit, sin índice por user_id) van por los runs del titular. con los nombres
// sql de sus columnas y sin las credenciales de EXPORT_OMIT; las tablas de oauth (hashes de credenciales de los
// daemons) no salen. account.test.ts exige que toda tabla del titular esté aquí o excluida con su porqué, que ninguna
// columna con pinta de secreto salga sin decidirlo y que ninguna página recorra la tabla entera ni ordene aparte
import { and, asc, eq, getTableColumns, getTableName, gte, inArray, sql, type SQL } from 'drizzle-orm';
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
  workoutEvaluation,
} from '../db/schema.js';

const OWNER_COLUMN = 'user_id';
// el texto json que guarda una columna *_json sale como json, no como cadena
const JSON_COLUMN_SUFFIX = '_json';
const KEY_PREFIX = '__key';
const ROWID = 'rowid';
const SEPARATOR = sql`, `;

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
  workoutEvaluation,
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

// las columnas (no nulas) que siguen al titular en el índice por el que pagina cada tabla; sin entrada, su índice es
// solo el titular (o es su clave) y basta el rowid
export const EXPORT_KEYS: Readonly<Partial<Record<ExportTable, readonly SQLiteColumn[]>>> = {
  consents: [consents.kind],
  auditLog: [auditLog.at],
  hevyWorkout: [hevyWorkout.id],
  hevyRoutine: [hevyRoutine.id],
  hevyTemplate: [hevyTemplate.id],
  hevyStaleWeek: [hevyStaleWeek.weekStart],
  weightEntry: [weightEntry.localDate, weightEntry.source],
  meal: [meal.localDate],
  dayLog: [dayLog.localDate],
  recipe: [recipe.nameKey],
  offSeen: [offSeen.ean],
  mealEstimate: [mealEstimate.localDate],
  agentFoodRef: [agentFoodRef.runId, agentFoodRef.foodRef],
  agentReply: [agentReply.runId],
  runnerNotice: [runnerNotice.runnerId],
  agentOptIn: [agentOptIn.kind],
  weeklyEvaluation: [weeklyEvaluation.weekStart],
  workoutEvaluation: [workoutEvaluation.workoutId],
  routineProposal: [routineProposal.routineId, routineProposal.exerciseId, routineProposal.basis],
  rhRunner: [rhRunner.clientId],
  rhSegment: [rhSegment.claimedAt],
  rhEvent: [rhEvent.runId, rhEvent.seq],
  rhMessage: [rhMessage.runId],
};

// las del kit sin índice por user_id: su run (indexado) es el primer paso del orden
export const EXPORT_VIA_RUN: Readonly<Partial<Record<ExportTable, SQLiteColumn>>> = { rhEvent: rhEvent.runId, rhMessage: rhMessage.runId };

export interface ExportPage {
  rows: Record<string, unknown>[];
  // la clave de la última fila: la siguiente página empieza tras ella
  last: unknown[] | null;
}

/** la consulta de una página: hasta `limit` filas del titular en `name` tras la clave `after` (null, desde el principio) */
export function exportPageQuery(userId: number, name: ExportTable, after: readonly unknown[] | null, limit: number) {
  const table: SQLiteTable = EXPORT_TABLES[name];
  const all = Object.entries(getTableColumns(table)) as [string, SQLiteColumn][];
  const owner = table === users ? users.id : all.find(([, column]) => column.name === OWNER_COLUMN)![1];
  const omitted = new Set(EXPORT_OMIT[name]);
  const key: SQL[] = [...(EXPORT_KEYS[name] ?? []).map((column) => sql`${column}`), sql`${sql.identifier(getTableName(table))}.${sql.raw(ROWID)}`];
  const run = EXPORT_VIA_RUN[name];
  // los runs del titular desde el de la última fila: una página no vuelve a recorrer los anteriores
  const runs = run && getDb().select({ id: rhRun.id }).from(rhRun).where(and(eq(rhRun.userId, userId), after ? gte(rhRun.id, after[0] as number) : undefined));
  return getDb()
    .select({ ...Object.fromEntries(all.filter(([field]) => !omitted.has(field))), ...Object.fromEntries(key.map((part, i) => [`${KEY_PREFIX}${i}`, part])) })
    .from(table)
    .where(
      and(
        eq(owner, userId),
        run && runs ? inArray(run, runs) : undefined,
        after ? sql`(${sql.join(key, SEPARATOR)}) > (${sql.join(after.map((value) => sql`${value}`), SEPARATOR)})` : undefined,
      ),
    )
    .orderBy(...key.map((part) => asc(part)))
    .limit(limit);
}

/** hasta `limit` filas del titular en `name` tras la clave `after`, con los nombres sql de sus columnas */
export function exportPage(userId: number, name: ExportTable, after: readonly unknown[] | null, limit: number): ExportPage {
  const columns = Object.entries(getTableColumns(EXPORT_TABLES[name])) as [string, SQLiteColumn][];
  const rows = exportPageQuery(userId, name, after, limit).all() as Record<string, unknown>[];
  const width = (EXPORT_KEYS[name]?.length ?? 0) + 1;
  return {
    rows: rows.map((row) =>
      Object.fromEntries(
        columns
          .filter(([field]) => field in row)
          .map(([field, column]) => {
            const value = row[field];
            return [column.name, column.name.endsWith(JSON_COLUMN_SUFFIX) && typeof value === 'string' ? JSON.parse(value) : value];
          }),
      ),
    ),
    last: rows.length ? Array.from({ length: width }, (_, i) => rows.at(-1)![`${KEY_PREFIX}${i}`]) : null,
  };
}
