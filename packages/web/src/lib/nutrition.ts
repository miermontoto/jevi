// utilidades de la ui de comida y peso: el día local del navegador, la comida por defecto según la hora, etiquetas
// de comidas, estados y orígenes, y formato de números en el idioma del titular
import { localDate, type DayStatus, type FoodSource, type ItemSource, type MealSlot, type Nutrients, type WeightSource } from '@jevi/contracts';
import { m } from '$lib/paraglide/messages';
import { getLocale } from '$lib/i18n';

// hasta esa hora (exclusiva) toca esa comida; después de la cena, entre horas
const SLOT_UNTIL_HOUR: readonly [number, MealSlot][] = [
  [11, 'breakfast'],
  [13, 'snack'],
  [17, 'lunch'],
  [20, 'snack'],
  [24, 'dinner'],
];
const KCAL_DIGITS = 0;
const GRAM_DIGITS = 1;

export const browserTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const today = (): string => localDate(Date.now(), browserTimeZone());
/** el día local de un instante, y el instante en que empieza un día local */
export const dateOfStart = (ms: number): string => localDate(ms, browserTimeZone());
export const localMidnight = (date: string): number => new Date(`${date}T00:00`).getTime();

export const defaultSlot = (hour = new Date().getHours()): MealSlot => SLOT_UNTIL_HOUR.find(([until]) => hour < until)?.[1] ?? 'snack';

export const SLOT_LABELS: Record<MealSlot, () => string> = {
  breakfast: m.slot_breakfast,
  lunch: m.slot_lunch,
  dinner: m.slot_dinner,
  snack: m.slot_snack,
};

export const STATUS_LABELS: Record<DayStatus, () => string> = {
  unlogged: m.day_status_unlogged,
  partial: m.day_status_partial,
  complete: m.day_status_complete,
};

export const SOURCE_LABELS: Record<ItemSource | FoodSource, () => string> = {
  user: m.source_user,
  recipe: m.source_recipe,
  ciqual: m.source_ciqual,
  usda: m.source_usda,
  off: m.source_off,
  manual: m.source_manual,
};

export const WEIGHT_SOURCE_LABELS: Record<WeightSource, () => string> = {
  manual: m.weight_source_manual,
  hevy: m.weight_source_hevy,
  healthkit: m.weight_source_healthkit,
  health_connect: m.weight_source_health_connect,
};

const formatter = (digits: number) => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: digits });
export const kcal = (value: number): string => m.kcal_value({ kcal: formatter(KCAL_DIGITS).format(value) });
export const grams = (value: number | null): string => m.grams_value({ grams: formatter(GRAM_DIGITS).format(value ?? 0) });
export const integer = (value: number): string => formatter(KCAL_DIGITS).format(value);
export const decimal = (value: number): string => formatter(GRAM_DIGITS).format(value);

// número de un input (acepta coma decimal); null si vacío o no numérico
export function parseAmount(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const value = typeof raw === 'number' ? raw : Number(raw.replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

// nutrientes tal como se teclean (texto: admite coma decimal)
export interface NutrientDraft {
  kcal: string;
  protein: string;
  carbs: string;
  fat: string;
  fiber: string;
}

export const emptyDraft = (): NutrientDraft => ({ kcal: '', protein: '', carbs: '', fat: '', fiber: '' });

// kcal y macros obligatorios y no negativos, fibra opcional; null si algo no vale
export function draftToNutrients(draft: NutrientDraft): Nutrients | null {
  const [kcalValue, protein, carbs, fat] = [draft.kcal, draft.protein, draft.carbs, draft.fat].map(parseAmount);
  const fiber = parseAmount(draft.fiber);
  if ([kcalValue, protein, carbs, fat].some((value) => value === null || value < 0) || (fiber !== null && fiber < 0)) return null;
  return { kcal: kcalValue!, protein: protein!, carbs: carbs!, fat: fat!, fiber, sugars: null, satFat: null, salt: null, alcohol: null };
}
