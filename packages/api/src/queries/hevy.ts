// filas de hevy por titular. cada escritura de la sync va en una transacción que antes comprueba que el titular
// sigue enlazado a esa cuenta de hevy: una sync en vuelo no reescribe nada tras una desconexión o un re-enlace
import { and, desc, eq, exists, gte, inArray, isNotNull, isNull, lt, lte, notInArray, or, sql } from 'drizzle-orm';
import { CONSENT_VERSIONS, HEALTH_DATA_CONSENT, isoWeekStart, type DeletionScope, type HevyConnectionStatus, type WeightSource } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import {
  consents,
  deletionLedger,
  hevyConnection,
  hevyRoutine,
  hevyStaleWeek,
  hevyTemplate,
  hevyWorkout,
  rhRun,
  routineProposal,
  userGoal,
  weeklyEvaluation,
  weeklyProposal,
  weightEntry,
  workoutEvaluation,
  type HevyConnection,
} from '../db/schema.js';
import { DELETION_SUBJECT_ALL, DELETION_SUBJECT_USER_PREFIX } from '../constants.js';

export type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

const HEVY_SCOPE: DeletionScope = 'hevy';
const HEVY_SOURCE: WeightSource = 'hevy';

// el titular ya no está enlazado a la cuenta de hevy con la que empezó la sync
export class HevyUnlinkedError extends Error {}

export function assertLinked(userId: number, hevyUserId: string, tx: Tx): void {
  const linked = tx
    .select({ userId: hevyConnection.userId })
    .from(hevyConnection)
    .where(and(eq(hevyConnection.userId, userId), eq(hevyConnection.hevyUserId, hevyUserId)))
    .get();
  if (!linked) throw new HevyUnlinkedError(`el titular ${userId} ya no está enlazado a esa cuenta de hevy`);
}

export const getHevyConnection = (userId: number): HevyConnection | null =>
  getDb().select().from(hevyConnection).where(eq(hevyConnection.userId, userId)).get() ?? null;

// el webhook y el enlace resuelven al titular por su cuenta de hevy
export const findHevyConnectionByHevyUser = (hevyUserId: string): HevyConnection | null =>
  getDb().select().from(hevyConnection).where(eq(hevyConnection.hevyUserId, hevyUserId)).get() ?? null;

export interface SealedHevyTokens {
  accessEnc: string;
  refreshEnc: string;
  expiresAt: Date;
}

export interface HevyLink extends SealedHevyTokens {
  hevyUserId: string;
  username: string | null;
  scopes: string;
}

// alta o reconexión de la misma cuenta (conserva el progreso de la sync); otra cuenta exige purgar antes
export const saveHevyLink = (userId: number, link: HevyLink): HevyConnection =>
  getDb()
    .insert(hevyConnection)
    .values({ userId, ...link, status: 'active', connectedAt: new Date() })
    .onConflictDoUpdate({ target: hevyConnection.userId, set: { ...link, status: 'active' } })
    .returning()
    .get();

// false si la conexión ya no existe (desconectada a mitad de un refresh)
export const saveHevyTokens = (userId: number, hevyUserId: string, tokens: SealedHevyTokens): boolean =>
  getDb()
    .update(hevyConnection)
    .set(tokens)
    .where(and(eq(hevyConnection.userId, userId), eq(hevyConnection.hevyUserId, hevyUserId)))
    .run().changes > 0;

// solo ese enlace: lo que descubra una sync del enlace anterior no toca el actual
export const setHevyStatus = (userId: number, hevyUserId: string, status: HevyConnectionStatus): void => {
  getDb()
    .update(hevyConnection)
    .set({ status })
    .where(and(eq(hevyConnection.userId, userId), eq(hevyConnection.hevyUserId, hevyUserId)))
    .run();
};

// a lo sumo una escritura por `throttleMs`
export const touchHevyActivity = (userId: number, now: Date, throttleMs: number): void => {
  getDb()
    .update(hevyConnection)
    .set({ lastActiveAt: now })
    .where(
      and(
        eq(hevyConnection.userId, userId),
        or(isNull(hevyConnection.lastActiveAt), lte(hevyConnection.lastActiveAt, new Date(now.getTime() - throttleMs))),
      ),
    )
    .run();
};

export interface HevySyncState {
  eventsWatermark?: Date;
  eventsPage?: number | null;
  eventsWalkAt?: Date | null;
  workoutsPage?: number | null;
  measurementsPage?: number | null;
  lastSyncAt?: Date;
}

export const setHevySyncState = (userId: number, hevyUserId: string, state: HevySyncState): void => {
  const changed = getDb()
    .update(hevyConnection)
    .set(state)
    .where(and(eq(hevyConnection.userId, userId), eq(hevyConnection.hevyUserId, hevyUserId)))
    .run().changes;
  if (!changed) throw new HevyUnlinkedError(`el titular ${userId} ya no está enlazado a esa cuenta de hevy`);
};

export interface HevyPollTiming {
  activeMs: number;
  idleMs: number;
  activeWindowMs: number;
}

// sondeo: activas, con el consentimiento de datos de salud vigente, y con algo pendiente (el backfill prioritario,
// un tramo del perezoso o de eventos) o cuyo último sync venció (activeMs si hubo actividad en activeWindowMs, si
// no idleMs)
/** operador (probe-routine): los enlaces activos que tienen esa rutina en su copia; si ninguno, todos los activos */
export function probeRoutineOwners(routineId: string): { userId: number; hevyUserId: string }[] {
  const active = getDb().select({ userId: hevyConnection.userId, hevyUserId: hevyConnection.hevyUserId }).from(hevyConnection).where(eq(hevyConnection.status, 'active')).all();
  const holders = new Set(getDb().select({ userId: hevyRoutine.userId }).from(hevyRoutine).where(eq(hevyRoutine.id, routineId)).all().map((row) => row.userId));
  const owners = active.filter((conn) => holders.has(conn.userId));
  return owners.length ? owners : active;
}

export const listDueHevyConnections = (now: number, { activeMs, idleMs, activeWindowMs }: HevyPollTiming): number[] =>
  getDb()
    .select({ userId: hevyConnection.userId })
    .from(hevyConnection)
    .where(
      and(
        eq(hevyConnection.status, 'active'),
        exists(
          getDb()
            .select({ id: consents.id })
            .from(consents)
            .where(
              and(
                eq(consents.userId, hevyConnection.userId),
                eq(consents.kind, HEALTH_DATA_CONSENT),
                eq(consents.version, CONSENT_VERSIONS[HEALTH_DATA_CONSENT]),
                isNull(consents.withdrawnAt),
              ),
            ),
        ),
        or(
          isNull(hevyConnection.eventsWatermark),
          isNull(hevyConnection.lastSyncAt),
          isNotNull(hevyConnection.eventsPage),
          isNotNull(hevyConnection.workoutsPage),
          isNotNull(hevyConnection.measurementsPage),
          sql`${hevyConnection.lastSyncAt} <= ${now} - case when ${hevyConnection.lastActiveAt} > ${now - activeWindowMs} then ${activeMs} else ${idleMs} end`,
        ),
      ),
    )
    .all()
    .map((row) => row.userId);

export interface HevyWorkoutRow {
  id: string;
  title: string;
  startTime: Date;
  endTime: Date;
  updatedAt: Date;
  payloadJson: string;
  inputHash: string;
}

export interface HevyTombstone {
  id: string;
  deletedAt: Date;
}

export interface HevyWorkoutBatch {
  upserts: HevyWorkoutRow[];
  tombstones: HevyTombstone[];
  timeZone: string;
  // estado de sync que entra con el lote (o nada entra)
  state?: HevySyncState;
}

// entrenos y lápidas con last write wins (updated_at contra deleted_at); marca viejas las semanas iso tocadas, la de
// antes y la de después de un cambio de fecha. devuelve cuántos cambiaron
export const applyHevyWorkouts = (userId: number, hevyUserId: string, batch: HevyWorkoutBatch): number =>
  getDb().transaction((tx) => {
    assertLinked(userId, hevyUserId, tx);
    const now = new Date();
    const ids = [...batch.upserts, ...batch.tombstones].map((item) => item.id);
    const current = new Map(
      (ids.length
        ? tx
            .select({ id: hevyWorkout.id, updatedAt: hevyWorkout.updatedAt, deletedAt: hevyWorkout.deletedAt, startTime: hevyWorkout.startTime, inputHash: hevyWorkout.inputHash })
            .from(hevyWorkout)
            .where(and(eq(hevyWorkout.userId, userId), inArray(hevyWorkout.id, ids)))
            .all()
        : []
      ).map((row) => [row.id, row]),
    );
    const weeks = new Set<string>();
    const touch = (start: Date | null | undefined) => start && weeks.add(isoWeekStart(start.getTime(), batch.timeZone));
    const target = [hevyWorkout.userId, hevyWorkout.id];

    const upserted = batch.upserts.filter((row) => {
      const cur = current.get(row.id);
      if (cur && (cur.deletedAt ? cur.deletedAt >= row.updatedAt : cur.updatedAt > row.updatedAt || cur.inputHash === row.inputHash)) return false;
      const values = { ...row, deletedAt: null, syncedAt: now };
      tx.insert(hevyWorkout).values({ userId, ...values }).onConflictDoUpdate({ target, set: values }).run();
      touch(cur?.startTime);
      touch(row.startTime);
      current.set(row.id, { ...row, deletedAt: null });
      return true;
    });
    const buried = batch.tombstones.filter(({ id, deletedAt }) => {
      const cur = current.get(id);
      if (cur && (cur.deletedAt || cur.updatedAt > deletedAt)) return false;
      const values = { title: null, startTime: null, endTime: null, payloadJson: null, inputHash: null, updatedAt: deletedAt, deletedAt, syncedAt: now };
      tx.insert(hevyWorkout).values({ userId, id, ...values }).onConflictDoUpdate({ target, set: values }).run();
      touch(cur?.startTime);
      current.set(id, { id, updatedAt: deletedAt, deletedAt, startTime: null, inputHash: null });
      return true;
    });

    if (weeks.size) {
      tx.insert(hevyStaleWeek)
        .values([...weeks].map((weekStart) => ({ userId, weekStart, markedAt: now })))
        .onConflictDoUpdate({ target: [hevyStaleWeek.userId, hevyStaleWeek.weekStart], set: { markedAt: now } })
        .run();
    }
    if (batch.state) tx.update(hevyConnection).set(batch.state).where(eq(hevyConnection.userId, userId)).run();
    return upserted.length + buried.length;
  });

export interface HevyRoutineRow {
  id: string;
  title: string;
  updatedAt: Date | null;
  payloadJson: string;
}

export interface HevyRoutineList {
  routines: HevyRoutineRow[];
  // el listado cupo entero: lo que ya no sale se borra (si no, solo entra lo traído)
  complete: boolean;
  syncedAt: Date;
}

export const saveHevyRoutines = (userId: number, hevyUserId: string, { routines, complete, syncedAt }: HevyRoutineList): void =>
  getDb().transaction((tx) => {
    assertLinked(userId, hevyUserId, tx);
    if (routines.length) {
      tx.insert(hevyRoutine)
        .values(routines.map((routine) => ({ userId, ...routine, syncedAt })))
        .onConflictDoUpdate({
          target: [hevyRoutine.userId, hevyRoutine.id],
          set: { title: sql`excluded.title`, updatedAt: sql`excluded.updated_at`, payloadJson: sql`excluded.payload_json`, syncedAt },
        })
        .run();
    }
    if (complete) {
      tx.delete(hevyRoutine)
        .where(and(eq(hevyRoutine.userId, userId), notInArray(hevyRoutine.id, routines.map((routine) => routine.id))))
        .run();
    }
    tx.update(hevyConnection).set({ routinesSyncedAt: syncedAt }).where(eq(hevyConnection.userId, userId)).run();
  });

export interface HevyTemplateRow {
  id: string;
  title: string;
  type: string;
  primaryMuscleGroup: string;
  secondaryMuscleGroups: string[];
  equipment: string | null;
  isCustom: boolean;
}

export const upsertHevyTemplates = (userId: number, hevyUserId: string, templates: HevyTemplateRow[]): void =>
  getDb().transaction((tx) => {
    assertLinked(userId, hevyUserId, tx);
    if (!templates.length) return;
    tx.insert(hevyTemplate)
      .values(templates.map((template) => ({ userId, ...template, syncedAt: new Date() })))
      .onConflictDoUpdate({
        target: [hevyTemplate.userId, hevyTemplate.id],
        set: {
          title: sql`excluded.title`,
          type: sql`excluded.type`,
          primaryMuscleGroup: sql`excluded.primary_muscle_group`,
          secondaryMuscleGroups: sql`excluded.secondary_muscle_groups`,
          equipment: sql`excluded.equipment`,
          isCustom: sql`excluded.is_custom`,
          syncedAt: sql`excluded.synced_at`,
        },
      })
      .run();
  });

// plantillas que referencian los entrenos sincronizados desde `since` (todos con null) o las rutinas y que aún no
// están: una sync cortada a medias las recupera en la siguiente, que mira desde el último sync completo
export const missingHevyTemplateIds = (userId: number, since: Date | null): string[] =>
  getDb()
    .all<{ id: string }>(
      sql`select id from (
        select json_extract(e.value, '$.exercise_template_id') as id
          from ${hevyWorkout}, json_each(${hevyWorkout.payloadJson}, '$.exercises') e
          where ${hevyWorkout.userId} = ${userId} and ${hevyWorkout.syncedAt} >= ${since?.getTime() ?? 0}
        union
        select json_extract(e.value, '$.exercise_template_id')
          from ${hevyRoutine}, json_each(${hevyRoutine.payloadJson}, '$.exercises') e
          where ${hevyRoutine.userId} = ${userId}
      ) where id is not null and id not in (select ${hevyTemplate.id} from ${hevyTemplate} where ${hevyTemplate.userId} = ${userId})`,
    )
    .map((row) => row.id);

export interface HevyWeightRow {
  localDate: string;
  kg: number;
  fatPct: number | null;
}

export const upsertHevyWeights = (userId: number, hevyUserId: string, weights: HevyWeightRow[], state?: HevySyncState): void =>
  getDb().transaction((tx) => {
    assertLinked(userId, hevyUserId, tx);
    const now = new Date();
    if (weights.length) {
      tx.insert(weightEntry)
        .values(weights.map((weight) => ({ userId, ...weight, source: HEVY_SOURCE, hevyDerived: true, updatedAt: now })))
        .onConflictDoUpdate({
          target: [weightEntry.userId, weightEntry.localDate, weightEntry.source],
          set: { kg: sql`excluded.kg`, fatPct: sql`excluded.fat_pct`, updatedAt: now },
        })
        .run();
    }
    if (state) tx.update(hevyConnection).set(state).where(eq(hevyConnection.userId, userId)).run();
  });

// el entreno ya está, vivo o como lápida
export const hasHevyWorkout = (userId: number, id: string): boolean =>
  getDb()
    .select({ id: hevyWorkout.id })
    .from(hevyWorkout)
    .where(and(eq(hevyWorkout.userId, userId), eq(hevyWorkout.id, id)))
    .get() !== undefined;

// un entreno que se puede evaluar: sincronizado con su payload y no borrado en hevy
export const hasSyncedHevyWorkout = (userId: number, id: string): boolean =>
  getDb()
    .select({ id: hevyWorkout.id })
    .from(hevyWorkout)
    .where(and(eq(hevyWorkout.userId, userId), eq(hevyWorkout.id, id), isNull(hevyWorkout.deletedAt), isNotNull(hevyWorkout.payloadJson)))
    .get() !== undefined;

// el entreno más reciente que una pasada de sync escribió (desde `since`) y que empezó desde `startedSince`: lo que evalúa
// la petición fija tras un entreno nuevo
export const latestSyncedWorkout = (userId: number, since: Date, startedSince: Date): string | null =>
  getDb()
    .select({ id: hevyWorkout.id })
    .from(hevyWorkout)
    .where(and(eq(hevyWorkout.userId, userId), isNull(hevyWorkout.deletedAt), isNotNull(hevyWorkout.payloadJson), gte(hevyWorkout.syncedAt, since), gte(hevyWorkout.startTime, startedSince)))
    .orderBy(desc(hevyWorkout.startTime))
    .limit(1)
    .get()?.id ?? null;

export interface WorkoutCursor {
  startTime: Date;
  id: string;
}

const WORKOUT_COLUMNS = { id: hevyWorkout.id, title: hevyWorkout.title, startTime: hevyWorkout.startTime, endTime: hevyWorkout.endTime, payloadJson: hevyWorkout.payloadJson };

// del más reciente al más antiguo; con `before`, los que van detrás de él en ese orden
export const listHevyWorkouts = (userId: number, limit: number, before?: WorkoutCursor) =>
  getDb()
    .select(WORKOUT_COLUMNS)
    .from(hevyWorkout)
    .where(
      and(
        eq(hevyWorkout.userId, userId),
        isNull(hevyWorkout.deletedAt),
        before && or(lt(hevyWorkout.startTime, before.startTime), and(eq(hevyWorkout.startTime, before.startTime), lt(hevyWorkout.id, before.id))),
      ),
    )
    .orderBy(desc(hevyWorkout.startTime), desc(hevyWorkout.id))
    .limit(limit)
    .all();

export const findHevyWorkout = (userId: number, id: string) =>
  getDb()
    .select(WORKOUT_COLUMNS)
    .from(hevyWorkout)
    .where(and(eq(hevyWorkout.userId, userId), eq(hevyWorkout.id, id), isNull(hevyWorkout.deletedAt)))
    .get() ?? null;

// los ids de los mismos entrenos, sin su payload: lo que sondea la pestaña de entreno
export const listRecentHevyWorkoutIds = (userId: number, limit: number): string[] =>
  getDb()
    .select({ id: hevyWorkout.id })
    .from(hevyWorkout)
    .where(and(eq(hevyWorkout.userId, userId), isNull(hevyWorkout.deletedAt)))
    .orderBy(desc(hevyWorkout.startTime), desc(hevyWorkout.id))
    .limit(limit)
    .all()
    .map((row) => row.id);

export const listHevyRoutines = (userId: number) =>
  getDb()
    .select({ id: hevyRoutine.id, title: hevyRoutine.title, updatedAt: hevyRoutine.updatedAt, payloadJson: hevyRoutine.payloadJson })
    .from(hevyRoutine)
    .where(eq(hevyRoutine.userId, userId))
    .orderBy(hevyRoutine.title)
    .all();

export const getHevyRoutine = (userId: number, id: string) =>
  getDb()
    .select({ id: hevyRoutine.id, title: hevyRoutine.title, updatedAt: hevyRoutine.updatedAt, payloadJson: hevyRoutine.payloadJson })
    .from(hevyRoutine)
    .where(and(eq(hevyRoutine.userId, userId), eq(hevyRoutine.id, id)))
    .get() ?? null;

// toda fila sacada de hevy del titular, conexión y tokens incluidos (y los runs de agentes que vieron un dato de hevy,
// con su feed en cascada; las propuestas de cambio de rutina con la respuesta de hevy que guardan; las revisiones
// semanales y propuestas que salieron de ellos y las evaluaciones de entrenos; y los objetivos propios que vinieron
// de una de esas propuestas: se vacían, el objetivo se queda), y su apunte en el ledger de borrados (replay-ledger lo
// re-aplica tras restaurar un backup, con su `at`). devuelve las filas borradas
export const purgeHevyData = (userId: number, at = new Date()): number =>
  getDb().transaction((tx) => {
    const removed = [
      tx.delete(hevyWorkout).where(eq(hevyWorkout.userId, userId)).run(),
      tx.delete(hevyRoutine).where(eq(hevyRoutine.userId, userId)).run(),
      tx.delete(hevyTemplate).where(eq(hevyTemplate.userId, userId)).run(),
      tx.delete(hevyStaleWeek).where(eq(hevyStaleWeek.userId, userId)).run(),
      tx.delete(weightEntry).where(and(eq(weightEntry.userId, userId), eq(weightEntry.hevyDerived, true))).run(),
      tx.delete(rhRun).where(and(eq(rhRun.userId, userId), eq(rhRun.hevyDerived, true))).run(),
      // antes que las propuestas semanales: la cascada de las del agente no se contaría
      tx.delete(routineProposal).where(and(eq(routineProposal.userId, userId), eq(routineProposal.hevyDerived, true))).run(),
      tx.delete(weeklyProposal).where(and(eq(weeklyProposal.userId, userId), eq(weeklyProposal.hevyDerived, true))).run(),
      tx.delete(weeklyEvaluation).where(and(eq(weeklyEvaluation.userId, userId), eq(weeklyEvaluation.hevyDerived, true))).run(),
      tx.delete(workoutEvaluation).where(and(eq(workoutEvaluation.userId, userId), eq(workoutEvaluation.hevyDerived, true))).run(),
      tx
        .update(userGoal)
        .set({ targets: null, hevyDerived: false })
        .where(and(eq(userGoal.userId, userId), eq(userGoal.hevyDerived, true)))
        .run(),
      tx.delete(hevyConnection).where(eq(hevyConnection.userId, userId)).run(),
    ].reduce((sum, result) => sum + result.changes, 0);
    tx.insert(deletionLedger).values({ subject: `${DELETION_SUBJECT_USER_PREFIX}${userId}`, scope: HEVY_SCOPE, at }).onConflictDoNothing().run();
    return removed;
  });

// purge-hevy --all: fin del acceso de la app a hevy, toda fila de hevy de todos los titulares
export const purgeAllHevyData = (at = new Date()): number =>
  getDb().transaction((tx) => {
    const removed = [
      tx.delete(hevyWorkout).run(),
      tx.delete(hevyRoutine).run(),
      tx.delete(hevyTemplate).run(),
      tx.delete(hevyStaleWeek).run(),
      tx.delete(weightEntry).where(eq(weightEntry.hevyDerived, true)).run(),
      tx.delete(rhRun).where(eq(rhRun.hevyDerived, true)).run(),
      tx.delete(routineProposal).where(eq(routineProposal.hevyDerived, true)).run(),
      tx.delete(weeklyProposal).where(eq(weeklyProposal.hevyDerived, true)).run(),
      tx.delete(weeklyEvaluation).where(eq(weeklyEvaluation.hevyDerived, true)).run(),
      tx.delete(workoutEvaluation).where(eq(workoutEvaluation.hevyDerived, true)).run(),
      tx.update(userGoal).set({ targets: null, hevyDerived: false }).where(eq(userGoal.hevyDerived, true)).run(),
      tx.delete(hevyConnection).run(),
    ].reduce((sum, result) => sum + result.changes, 0);
    tx.insert(deletionLedger).values({ subject: DELETION_SUBJECT_ALL, scope: HEVY_SCOPE, at }).onConflictDoNothing().run();
    return removed;
  });
