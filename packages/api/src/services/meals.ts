// registro manual de comidas: cada línea con alimento se resuelve a su ficha y se guarda con la foto de sus
// nutrientes para esos gramos; una línea manual lleva los suyos. ninguna línea pasa de MAX_ITEM_KCAL. el día suma
// solo lo confirmado y su estado sale de lo declarado o, sin declarar, de si hay algo registrado
import {
  GRAMS_PER_100,
  localDate,
  MANUAL_SOURCE,
  MAX_ITEM_KCAL,
  parseFoodRef,
  pickNutrients,
  scaleNutrients,
  sumNutrients,
  type DayLogResponse,
  type Locale,
  type MealCreateRequest,
  type MealItemView,
} from '@jevi/contracts';
import { createMeal, getDayCompleteness, listDayMeals, type NewMealItem } from '../queries/meals.js';
import { getFood } from './foods.js';
import type { MealItemRow } from '../db/schema.js';

export type LogMealResult = { id: number } | { error: 'unknown_food' | 'too_much_energy' };

export function logMeal(userId: number, request: MealCreateRequest, { locale, timeZone, now }: { locale: Locale; timeZone: string; now: number }): LogMealResult {
  const items = request.items.map((input): NewMealItem | null => {
    if (!('ref' in input)) return { foodRef: null, source: MANUAL_SOURCE, name: input.name, brand: null, grams: null, basis: 'manual', nutrients: input.nutrients };
    const food = getFood(userId, input.ref, locale);
    return food && { foodRef: food.ref, source: food.source, name: food.name, brand: food.brand, grams: input.grams, basis: input.basis, nutrients: scaleNutrients(food.per100, input.grams / GRAMS_PER_100) };
  });
  if (items.some((item) => item === null)) return { error: 'unknown_food' };
  const resolved = items as NewMealItem[];
  if (resolved.some((item) => item.nutrients.kcal > MAX_ITEM_KCAL)) return { error: 'too_much_energy' };
  const eatenAt = request.localDate === localDate(now, timeZone) ? new Date(now) : null;
  return { id: createMeal(userId, { localDate: request.localDate, slot: request.slot, eatenAt }, resolved) };
}

export const mealItemView = (item: MealItemRow): MealItemView => ({
  id: item.id,
  ref: item.foodRef && parseFoodRef(item.foodRef) ? (item.foodRef as MealItemView['ref']) : null,
  source: item.source,
  name: item.name,
  brand: item.brand,
  grams: item.grams,
  basis: item.basis,
  nutrients: pickNutrients(item),
});

export function dayLogView(userId: number, date: string): DayLogResponse {
  const meals = listDayMeals(userId, date).map((meal) => ({ id: meal.id, slot: meal.slot, items: meal.items.map(mealItemView) }));
  const items = meals.flatMap((meal) => meal.items);
  return {
    date,
    status: getDayCompleteness(userId, date) ?? (items.length ? 'partial' : 'unlogged'),
    totals: sumNutrients(items.map((item) => item.nutrients)),
    meals,
  };
}
