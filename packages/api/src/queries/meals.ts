// registro de comidas por titular: comidas y sus líneas (con la foto de nutrientes), la completitud declarada de cada
// día y lo último registrado (recientes y productos de off ya usados, para la búsqueda)
import { and, asc, desc, eq, gt, inArray, isNotNull, max, sql } from 'drizzle-orm';
import { CONFIRMED_MEAL, MAX_ITEM_KCAL, pickNutrients, scaleNutrients, type DayCompleteness, type FoodRef, type ItemSource, type MealItemBasis, type MealSlot, type Nutrients } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { dayLog, meal, mealItem, type MealItemRow } from '../db/schema.js';

export interface NewMealItem {
  foodRef: FoodRef | null;
  source: ItemSource;
  name: string;
  brand: string | null;
  grams: number | null;
  basis: MealItemBasis;
  nutrients: Nutrients;
}

export interface NewMeal {
  localDate: string;
  slot: MealSlot;
  eatenAt: Date | null;
}

export const createMeal = (userId: number, newMeal: NewMeal, items: readonly NewMealItem[]): number =>
  getDb().transaction((tx) => {
    const { id } = tx
      .insert(meal)
      .values({ userId, ...newMeal, status: CONFIRMED_MEAL, createdAt: new Date() })
      .returning({ id: meal.id })
      .get();
    tx.insert(mealItem)
      .values(items.map(({ nutrients, ...item }) => ({ userId, mealId: id, ...item, ...nutrients })))
      .run();
    return id;
  });

export interface DayMealRow {
  id: number;
  slot: MealSlot;
  items: MealItemRow[];
}

// comidas confirmadas del día con sus líneas, en el orden en que se registraron
export function listDayMeals(userId: number, localDate: string): DayMealRow[] {
  const rows = getDb()
    .select({ meal: { id: meal.id, slot: meal.slot }, item: mealItem })
    .from(meal)
    .innerJoin(mealItem, eq(mealItem.mealId, meal.id))
    .where(and(eq(meal.userId, userId), eq(mealItem.userId, userId), eq(meal.localDate, localDate), eq(meal.status, CONFIRMED_MEAL)))
    .orderBy(asc(meal.id), asc(mealItem.id))
    .all();
  const meals = new Map<number, DayMealRow>();
  rows.forEach(({ meal: m, item }) => {
    const entry = meals.get(m.id) ?? { id: m.id, slot: m.slot, items: [] };
    entry.items.push(item);
    meals.set(m.id, entry);
  });
  return [...meals.values()];
}

export const getDayCompleteness = (userId: number, localDate: string): DayCompleteness | null =>
  getDb()
    .select({ completeness: dayLog.completeness })
    .from(dayLog)
    .where(and(eq(dayLog.userId, userId), eq(dayLog.localDate, localDate)))
    .get()?.completeness ?? null;

export const setDayCompleteness = (userId: number, localDate: string, completeness: DayCompleteness): void => {
  const updatedAt = new Date();
  getDb()
    .insert(dayLog)
    .values({ userId, localDate, completeness, updatedAt })
    .onConflictDoUpdate({ target: [dayLog.userId, dayLog.localDate], set: { completeness, updatedAt } })
    .run();
};

// la línea escalada pasaría de MAX_ITEM_KCAL, como al registrarla
export class TooMuchEnergyError extends Error {}

// los nutrientes de la línea escalan con los gramos (la foto no se recalcula desde el alimento, que pudo cambiar).
// null si no es del titular o no tiene gramos (las manuales)
export const updateMealItemGrams = (userId: number, id: number, grams: number): MealItemRow | null =>
  getDb().transaction((tx) => {
    const item = tx
      .select()
      .from(mealItem)
      .where(and(eq(mealItem.userId, userId), eq(mealItem.id, id)))
      .get();
    if (!item?.grams) return null;
    const nutrients = scaleNutrients(pickNutrients(item), grams / item.grams);
    if (nutrients.kcal > MAX_ITEM_KCAL) throw new TooMuchEnergyError();
    return tx
      .update(mealItem)
      .set({ grams, ...nutrients })
      .where(and(eq(mealItem.userId, userId), eq(mealItem.id, id)))
      .returning()
      .get();
  });

// borra la línea y, si era la última, su comida
export const deleteMealItem = (userId: number, id: number): boolean =>
  getDb().transaction((tx) => {
    const removed = tx
      .delete(mealItem)
      .where(and(eq(mealItem.userId, userId), eq(mealItem.id, id)))
      .returning({ mealId: mealItem.mealId })
      .get();
    if (!removed) return false;
    const left = tx
      .select({ id: mealItem.id })
      .from(mealItem)
      .where(and(eq(mealItem.userId, userId), eq(mealItem.mealId, removed.mealId)))
      .get();
    if (!left) tx.delete(meal).where(and(eq(meal.userId, userId), eq(meal.id, removed.mealId))).run();
    return true;
  });

export interface RecentMealItem {
  localDate: string;
  slot: MealSlot;
  item: MealItemRow;
}

// las últimas líneas con alimento de comidas confirmadas, de la más reciente a la más antigua
export const listRecentMealItems = (userId: number, limit: number): RecentMealItem[] =>
  getDb()
    .select({ localDate: meal.localDate, slot: meal.slot, item: mealItem })
    .from(mealItem)
    .innerJoin(meal, eq(meal.id, mealItem.mealId))
    .where(and(eq(mealItem.userId, userId), eq(meal.userId, userId), eq(meal.status, CONFIRMED_MEAL), isNotNull(mealItem.foodRef)))
    .orderBy(desc(mealItem.id))
    .limit(limit)
    .all();

// la última línea registrada de cada alimento distinto (con gramos: de ella sale su valor por 100 g). `terms`
// (plegados) filtra por nombre o marca; `source` por origen
export function listLastLoggedFoods(userId: number, limit: number, { terms = [], source }: { terms?: readonly string[]; source?: ItemSource } = {}): MealItemRow[] {
  const latest = getDb()
    .select({ id: max(mealItem.id) })
    .from(mealItem)
    .where(
      and(
        eq(mealItem.userId, userId),
        isNotNull(mealItem.foodRef),
        gt(mealItem.grams, 0),
        source ? eq(mealItem.source, source) : undefined,
        ...terms.map((term) => sql`unaccent(${mealItem.name} || ' ' || coalesce(${mealItem.brand}, '')) like ${`%${term}%`}`),
      ),
    )
    .groupBy(mealItem.foodRef);
  return getDb()
    .select()
    .from(mealItem)
    .where(and(eq(mealItem.userId, userId), inArray(mealItem.id, latest)))
    .orderBy(desc(mealItem.id))
    .limit(limit)
    .all();
}
