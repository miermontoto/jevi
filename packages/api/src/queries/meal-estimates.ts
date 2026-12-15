// estimaciones de comida por titular: lo que pidió estimar, el run de su agente y la propuesta, que no cuenta hasta
// que la confirma. las transiciones son condicionales (de un estado abierto): una propuesta tardía no reabre una
// estimación ya confirmada, descartada o caducada
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import { MEAL_ESTIMATE_OPEN, type MealEstimateStatus, type MealInputKind, type MealProposal, type MealSlot } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { mealEstimate, type MealEstimateRow } from '../db/schema.js';
import { createMeal, type NewMeal, type NewMealItem } from './meals.js';

export interface NewMealEstimate {
  localDate: string;
  slot: MealSlot;
  input: MealInputKind;
  inputText: string | null;
}

export const createMealEstimate = (userId: number, estimate: NewMealEstimate): MealEstimateRow => {
  const now = new Date();
  return getDb()
    .insert(mealEstimate)
    .values({ userId, ...estimate, createdAt: now, updatedAt: now })
    .returning()
    .get();
};

export const setMealEstimateRun = (userId: number, id: number, runId: number): void => {
  getDb()
    .update(mealEstimate)
    .set({ runId, updatedAt: new Date() })
    .where(and(eq(mealEstimate.userId, userId), eq(mealEstimate.id, id)))
    .run();
};

// la estimación sin run (el host lo rechazó al crearlo)
export const deleteMealEstimate = (userId: number, id: number): void => {
  getDb()
    .delete(mealEstimate)
    .where(and(eq(mealEstimate.userId, userId), eq(mealEstimate.id, id)))
    .run();
};

export const getMealEstimate = (userId: number, id: number): MealEstimateRow | null =>
  getDb()
    .select()
    .from(mealEstimate)
    .where(and(eq(mealEstimate.userId, userId), eq(mealEstimate.id, id)))
    .get() ?? null;

export const getMealEstimateByRun = (userId: number, runId: number): MealEstimateRow | null =>
  getDb()
    .select()
    .from(mealEstimate)
    .where(and(eq(mealEstimate.userId, userId), eq(mealEstimate.runId, runId)))
    .get() ?? null;

export const listMealEstimates = (userId: number, localDate: string, statuses: readonly MealEstimateStatus[]): MealEstimateRow[] =>
  getDb()
    .select()
    .from(mealEstimate)
    .where(and(eq(mealEstimate.userId, userId), eq(mealEstimate.localDate, localDate), inArray(mealEstimate.status, [...statuses])))
    .orderBy(desc(mealEstimate.id))
    .all();

// la última propuesta válida sustituye a la anterior; false si la estimación ya no está abierta
export const saveMealProposal = (userId: number, id: number, proposal: MealProposal, ai: { model: string | null; provider: string | null }): boolean =>
  getDb()
    .update(mealEstimate)
    .set({ proposal, status: 'proposed', aiModel: ai.model, aiProvider: ai.provider, updatedAt: new Date() })
    .where(and(eq(mealEstimate.userId, userId), eq(mealEstimate.id, id), inArray(mealEstimate.status, [...MEAL_ESTIMATE_OPEN])))
    .run().changes > 0;

// pasa a `to` solo desde uno de `from`
export const moveMealEstimate = (userId: number, id: number, from: readonly MealEstimateStatus[], to: MealEstimateStatus): boolean =>
  getDb()
    .update(mealEstimate)
    .set({ status: to, updatedAt: new Date() })
    .where(and(eq(mealEstimate.userId, userId), eq(mealEstimate.id, id), inArray(mealEstimate.status, [...from])))
    .run().changes > 0;

// retención: las propuestas de todos los titulares sin tocar desde antes de `before` caducan
export const expireStaleMealEstimates = (before: Date, now = new Date()): number =>
  getDb()
    .update(mealEstimate)
    .set({ status: 'expired', updatedAt: now })
    .where(and(eq(mealEstimate.status, 'proposed'), lt(mealEstimate.updatedAt, before)))
    .run().changes;

export const markMealEstimateRequeued = (userId: number, id: number): void => {
  getDb()
    .update(mealEstimate)
    .set({ requeued: true, updatedAt: new Date() })
    .where(and(eq(mealEstimate.userId, userId), eq(mealEstimate.id, id)))
    .run();
};

// el modelo que el daemon dijo que usó, al cerrar el turno
export const setMealEstimateModel = (userId: number, id: number, model: string): void => {
  getDb()
    .update(mealEstimate)
    .set({ aiModel: model, updatedAt: new Date() })
    .where(and(eq(mealEstimate.userId, userId), eq(mealEstimate.id, id)))
    .run();
};

// registra la comida y cierra la propuesta en una transacción; null si ya no estaba propuesta
export const confirmMealEstimate = (userId: number, id: number, newMeal: NewMeal, items: readonly NewMealItem[]): number | null =>
  getDb().transaction((tx) => {
    const open = tx
      .update(mealEstimate)
      .set({ status: 'confirmed', updatedAt: new Date() })
      .where(and(eq(mealEstimate.userId, userId), eq(mealEstimate.id, id), eq(mealEstimate.status, 'proposed')))
      .run().changes;
    if (!open) return null;
    const mealId = createMeal(userId, newMeal, items);
    tx.update(mealEstimate)
      .set({ mealId })
      .where(and(eq(mealEstimate.userId, userId), eq(mealEstimate.id, id)))
      .run();
    return mealId;
  });
