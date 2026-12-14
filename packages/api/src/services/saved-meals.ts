// comidas guardadas: copian las líneas de un día y momento con su foto de nutrientes y se vuelven a registrar tal
// cual (editar luego un alimento no las cambia, como no cambia lo ya registrado)
import { MEAL_LIBRARY_LIMITS, pickNutrients, sumNutrients, type FoodRef, type SavedMeal, type SavedMealCreateRequest, type SavedMealLogRequest } from '@jevi/contracts';
import { createMeal, listDayMeals, type NewMealItem } from '../queries/meals.js';
import { countSavedMeals, createSavedMeal, getSavedMeal, touchSavedMeal, type SavedMealWithItems } from '../queries/saved-meals.js';
import { eatenAtFor, mealItemView, type MealLogContext } from './meals.js';
import type { MealItemRow } from '../db/schema.js';
import { MAX_MEAL_ITEMS } from '../constants.js';

export type SavedMealError = 'not_found' | 'library_full' | 'too_many_items';

const copyOf = (item: Omit<MealItemRow, 'id' | 'mealId' | 'userId'>): NewMealItem => ({
  foodRef: item.foodRef as FoodRef | null,
  source: item.source,
  name: item.name,
  brand: item.brand,
  grams: item.grams,
  basis: item.basis,
  nutrients: pickNutrients(item),
});

export function savedMealView({ meal, items }: SavedMealWithItems): SavedMeal {
  const views = items.map(mealItemView);
  return { id: meal.id, name: meal.name, slot: meal.slot, items: views, totals: sumNutrients(views.map((item) => item.nutrients)), lastUsedAt: meal.lastUsedAt?.getTime() ?? null };
}

/** guarda lo registrado ese día en ese momento; not_found si no hay nada y too_many_items si no cabe en una comida
 *  (varias comidas en el mismo momento): nunca se guarda solo una parte */
export function saveMeal(userId: number, request: SavedMealCreateRequest): SavedMeal | { error: SavedMealError } {
  if (countSavedMeals(userId) >= MEAL_LIBRARY_LIMITS.savedMeals) return { error: 'library_full' };
  const items = listDayMeals(userId, request.localDate)
    .filter((meal) => meal.slot === request.slot)
    .flatMap((meal) => meal.items);
  if (!items.length) return { error: 'not_found' };
  if (items.length > MAX_MEAL_ITEMS) return { error: 'too_many_items' };
  const id = createSavedMeal(userId, { name: request.name, slot: request.slot }, items.map(copyOf));
  return savedMealView(getSavedMeal(userId, id)!);
}

/** registra la comida guardada en ese día y momento; false si no es del titular */
export function logSavedMeal(userId: number, id: number, request: SavedMealLogRequest, context: Pick<MealLogContext, 'timeZone' | 'now'>): boolean {
  const saved = getSavedMeal(userId, id);
  if (!saved) return false;
  createMeal(userId, { localDate: request.localDate, slot: request.slot, eatenAt: eatenAtFor(request.localDate, context) }, saved.items.map(copyOf));
  touchSavedMeal(userId, id, new Date(context.now));
  return true;
}
