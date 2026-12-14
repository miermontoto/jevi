// comidas guardadas del titular: copia de unas líneas ya registradas (con su foto de nutrientes) para volver a
// registrarlas de un toque. primero las usadas hace menos
import { and, asc, count, desc, eq, inArray } from 'drizzle-orm';
import type { MealSlot } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { savedMeal, savedMealItem, type SavedMealItemRow, type SavedMealRow } from '../db/schema.js';
import type { NewMealItem } from './meals.js';

export interface SavedMealWithItems {
  meal: SavedMealRow;
  items: SavedMealItemRow[];
}

function withItems(userId: number, meals: readonly SavedMealRow[]): SavedMealWithItems[] {
  const ids = meals.map((row) => row.id);
  const items = ids.length
    ? getDb()
        .select()
        .from(savedMealItem)
        .where(and(eq(savedMealItem.userId, userId), inArray(savedMealItem.savedMealId, ids)))
        .orderBy(asc(savedMealItem.id))
        .all()
    : [];
  return meals.map((row) => ({ meal: row, items: items.filter((item) => item.savedMealId === row.id) }));
}

// sin usar van al final (null es el menor en sqlite)
export const listSavedMeals = (userId: number): SavedMealWithItems[] =>
  withItems(userId, getDb().select().from(savedMeal).where(eq(savedMeal.userId, userId)).orderBy(desc(savedMeal.lastUsedAt), desc(savedMeal.id)).all());

export const countSavedMeals = (userId: number): number => getDb().select({ n: count() }).from(savedMeal).where(eq(savedMeal.userId, userId)).get()?.n ?? 0;

export function getSavedMeal(userId: number, id: number): SavedMealWithItems | null {
  const row = getDb().select().from(savedMeal).where(and(eq(savedMeal.userId, userId), eq(savedMeal.id, id))).get();
  return row ? withItems(userId, [row])[0]! : null;
}

export const createSavedMeal = (userId: number, input: { name: string; slot: MealSlot }, items: readonly NewMealItem[]): number =>
  getDb().transaction((tx) => {
    const { id } = tx
      .insert(savedMeal)
      .values({ userId, ...input, createdAt: new Date() })
      .returning({ id: savedMeal.id })
      .get();
    tx.insert(savedMealItem)
      .values(items.map(({ nutrients, ...item }) => ({ userId, savedMealId: id, ...item, ...nutrients })))
      .run();
    return id;
  });

export const touchSavedMeal = (userId: number, id: number, at: Date): void => {
  getDb()
    .update(savedMeal)
    .set({ lastUsedAt: at })
    .where(and(eq(savedMeal.userId, userId), eq(savedMeal.id, id)))
    .run();
};

export const deleteSavedMeal = (userId: number, id: number): boolean =>
  getDb().delete(savedMeal).where(and(eq(savedMeal.userId, userId), eq(savedMeal.id, id))).run().changes > 0;
