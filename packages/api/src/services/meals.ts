// registro manual de comidas: cada línea con alimento se resuelve a su ficha y se guarda con la foto de sus
// nutrientes para esos gramos; una línea manual lleva los suyos. ninguna línea pasa de MAX_ITEM_KCAL ni lleva un
// nutriente que no sea finito (la ficha de una receta guardada antes de validarlo). el día suma solo lo confirmado y su estado sale de lo declarado o, sin declarar, de si hay algo registrado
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
  type Nutrients,
} from '@jevi/contracts';
import { createMeal, getDayCompleteness, listDayMeals, type NewMeal, type NewMealItem } from '../queries/meals.js';
import { getFood } from './foods.js';
import type { MealItemRow } from '../db/schema.js';

export type MealLogError = 'unknown_food' | 'too_much_energy';
const finite = (nutrients: Nutrients): boolean => Object.values(nutrients).every((value) => value === null || Number.isFinite(value));
export type LogMealResult = { id: number } | { error: MealLogError };
export interface MealLogContext {
  locale: Locale;
  timeZone: string;
  now: number;
}

// el momento en que se comió solo se sabe si se registra el mismo día
export const eatenAtFor = (date: string, { timeZone, now }: Pick<MealLogContext, 'timeZone' | 'now'>): Date | null =>
  date === localDate(now, timeZone) ? new Date(now) : null;

/** las líneas resueltas a sus fichas (lo que se guardará), o por qué no se puede registrar */
export function resolveMeal(userId: number, request: MealCreateRequest, context: MealLogContext): { meal: NewMeal; items: NewMealItem[] } | { error: MealLogError } {
  const { locale } = context;
  const items = request.items.map((input): NewMealItem | null => {
    if (!('ref' in input)) return { foodRef: null, source: MANUAL_SOURCE, name: input.name, brand: null, grams: null, basis: 'manual', nutrients: input.nutrients };
    const food = getFood(userId, input.ref, locale);
    return food && { foodRef: food.ref, source: food.source, name: food.name, brand: food.brand, grams: input.grams, basis: input.basis, nutrients: scaleNutrients(food.per100, input.grams / GRAMS_PER_100) };
  });
  if (items.some((item) => item === null)) return { error: 'unknown_food' };
  const resolved = items as NewMealItem[];
  if (resolved.some((item) => !finite(item.nutrients) || item.nutrients.kcal > MAX_ITEM_KCAL)) return { error: 'too_much_energy' };
  return { meal: { localDate: request.localDate, slot: request.slot, eatenAt: eatenAtFor(request.localDate, context) }, items: resolved };
}

export function logMeal(userId: number, request: MealCreateRequest, context: MealLogContext): LogMealResult {
  const resolved = resolveMeal(userId, request, context);
  return 'error' in resolved ? resolved : { id: createMeal(userId, resolved.meal, resolved.items) };
}

// también las de una comida guardada (saved_meal_item: mismas columnas salvo la comida)
export const mealItemView = (item: Omit<MealItemRow, 'mealId'>): MealItemView => ({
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
