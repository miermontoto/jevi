// la evaluación de cada entreno por titular, con lo que se le envió al agente y lo que devolvió. las transiciones son
// condicionales (desde un estado abierto), como en la semanal: un envío tardío no reabre una fallida
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { WeeklyStatus, WeeklyTrigger, WorkoutEvaluation } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { workoutEvaluation, type WorkoutEvaluationRow, type WorkoutSent } from '../db/schema.js';

// null si ya hay una de ese entreno (dos peticiones a la vez: la otra la creó)
export const createWorkoutEvaluation = (userId: number, workoutId: string, trigger: WeeklyTrigger): WorkoutEvaluationRow | null => {
  const now = new Date();
  return getDb().insert(workoutEvaluation).values({ userId, workoutId, trigger, createdAt: now, updatedAt: now }).onConflictDoNothing().returning().get() ?? null;
};

// una fallida vuelve a evaluating desde cero; null si no estaba fallida
export const reopenWorkoutEvaluation = (userId: number, id: number, trigger: WeeklyTrigger): WorkoutEvaluationRow | null =>
  getDb()
    .update(workoutEvaluation)
    .set({ trigger, status: 'evaluating', runId: null, requeued: false, attempts: 0, sent: null, bundleHash: null, evaluation: null, aiModel: null, aiProvider: null, reportedAt: null, updatedAt: new Date() })
    .where(and(eq(workoutEvaluation.userId, userId), eq(workoutEvaluation.id, id), eq(workoutEvaluation.status, 'failed')))
    .returning()
    .get() ?? null;

export const getWorkoutEvaluation = (userId: number, id: number): WorkoutEvaluationRow | null => getDb()
    .select()
    .from(workoutEvaluation)
    .where(and(eq(workoutEvaluation.userId, userId), eq(workoutEvaluation.id, id)))
    .get() ?? null;

export const getWorkoutEvaluationByWorkout = (userId: number, workoutId: string): WorkoutEvaluationRow | null =>
  getDb()
    .select()
    .from(workoutEvaluation)
    .where(and(eq(workoutEvaluation.userId, userId), eq(workoutEvaluation.workoutId, workoutId)))
    .get() ?? null;

export const listWorkoutEvaluations = (userId: number, workoutIds: readonly string[]): WorkoutEvaluationRow[] =>
  workoutIds.length
    ? getDb()
        .select()
        .from(workoutEvaluation)
        .where(and(eq(workoutEvaluation.userId, userId), inArray(workoutEvaluation.workoutId, [...workoutIds])))
        .all()
    : [];

// las hechas de otros entrenos, de la más reciente a la más antigua
export const listPriorWorkoutEvaluations = (userId: number, id: number, limit: number): WorkoutEvaluationRow[] =>
  getDb()
    .select()
    .from(workoutEvaluation)
    .where(and(eq(workoutEvaluation.userId, userId), eq(workoutEvaluation.status, 'done'), ne(workoutEvaluation.id, id)))
    .orderBy(desc(workoutEvaluation.createdAt))
    .limit(limit)
    .all();

const updateEvaluation = (userId: number, id: number, set: Partial<typeof workoutEvaluation.$inferInsert>, statuses?: readonly WeeklyStatus[]): boolean =>
  getDb()
    .update(workoutEvaluation)
    .set({ ...set, updatedAt: new Date() })
    .where(and(eq(workoutEvaluation.userId, userId), eq(workoutEvaluation.id, id), statuses ? inArray(workoutEvaluation.status, [...statuses]) : undefined))
    .run().changes > 0;

export const setWorkoutEvaluationRun = (userId: number, id: number, runId: number): void => {
  updateEvaluation(userId, id, { runId });
};

export const saveWorkoutSent = (userId: number, id: number, sent: WorkoutSent): void => {
  updateEvaluation(userId, id, { sent, bundleHash: sent.bundle.hash });
};

// un envío que el lint rechazó; devuelve los intentos gastados
export const recordWorkoutAttempt = (userId: number, id: number): number =>
  getDb()
    .update(workoutEvaluation)
    .set({ attempts: sql`${workoutEvaluation.attempts} + 1`, updatedAt: new Date() })
    .where(and(eq(workoutEvaluation.userId, userId), eq(workoutEvaluation.id, id)))
    .returning({ attempts: workoutEvaluation.attempts })
    .get()?.attempts ?? 0;

// la que pasó el lint (sustituye a la anterior del mismo run); false si ya no estaba abierta o el titular ya informó
export const saveWorkoutEvaluationResult = (userId: number, id: number, evaluation: WorkoutEvaluation, ai: { model: string | null; provider: string | null }): boolean =>
  getDb()
    .update(workoutEvaluation)
    .set({ evaluation, status: 'done', aiModel: ai.model, aiProvider: ai.provider, updatedAt: new Date() })
    .where(and(eq(workoutEvaluation.userId, userId), eq(workoutEvaluation.id, id), inArray(workoutEvaluation.status, ['evaluating', 'done']), isNull(workoutEvaluation.reportedAt)))
    .run().changes > 0;

export const setWorkoutEvaluationModel = (userId: number, id: number, model: string): void => {
  updateEvaluation(userId, id, { aiModel: model });
};

export const markWorkoutEvaluationRequeued = (userId: number, id: number): void => {
  updateEvaluation(userId, id, { requeued: true });
};

// pasa a `to` solo desde uno de `from`
export const moveWorkoutEvaluation = (userId: number, id: number, from: readonly WeeklyStatus[], to: WeeklyStatus): boolean => updateEvaluation(userId, id, { status: to }, from);

// solo una hecha, y una vez
export const markWorkoutEvaluationReported = (userId: number, id: number): boolean =>
  getDb()
    .update(workoutEvaluation)
    .set({ reportedAt: new Date() })
    .where(and(eq(workoutEvaluation.userId, userId), eq(workoutEvaluation.id, id), eq(workoutEvaluation.status, 'done'), isNull(workoutEvaluation.reportedAt)))
    .run().changes > 0;
