// validación compartida de lo que llega a /api/foods, /api/meals, /api/recipes y /api/saved-meals: nutrientes (por
// 100 g o de una línea, de nutrient-schemas.ts), alimentos propios, comidas, recetas, comidas guardadas y el texto de
// una comida. un opcional que falte llega como null
import { z } from 'zod';
import { isLocalDate, MEAL_LIBRARY_LIMITS, MEAL_TEXT_MAX_CHARS, MEAL_SLOTS, normalizeGtin, parseFoodRef, type FoodRef } from '@jevi/contracts';
import { nutrientsSchema, per100Schema } from '../nutrient-schemas.js';
import { FOOD_NAME_MAX_LENGTH, FOOD_SEARCH_LIMIT, MAX_ITEM_GRAMS, MAX_MEAL_ITEMS } from '../constants.js';

// una línea manual puede declarar más de MAX_ITEM_KCAL: la rechaza el servicio con su propio error
const MAX_MANUAL_KCAL = 100_000;
// id de fila en el path: entero positivo en decimal, sin signo, exponente ni ceros delante
const ID_RE = /^[1-9]\d{0,9}$/;

const name = z.string().trim().min(1).max(FOOD_NAME_MAX_LENGTH);
const optionalText = z
  .string()
  .trim()
  .max(FOOD_NAME_MAX_LENGTH)
  .nullish()
  .transform((value) => value || null);

export const localDateSchema = z.string().refine(isLocalDate);

export const idSchema = z
  .string()
  .regex(ID_RE)
  .transform(Number);

// ?limit= entero de 1 al máximo; ausente o inválido, el de por defecto (en sqlite un LIMIT negativo no limita)
export const searchLimitSchema = z.coerce.number().int().min(1).max(FOOD_SEARCH_LIMIT.max).catch(FOOD_SEARCH_LIMIT.default);

export const gtinSchema = z
  .string()
  .refine((value) => normalizeGtin(value) !== null)
  .transform((value) => normalizeGtin(value)!);

export const foodRefSchema = z
  .string()
  .refine((value) => parseFoodRef(value) !== null)
  .transform((value) => value as FoodRef);

export const userFoodSchema = z
  .object({
    name,
    brand: optionalText,
    ean: gtinSchema.nullish().transform((value) => value ?? null),
    servingG: z
      .number()
      .positive()
      .max(MAX_ITEM_GRAMS)
      .nullish()
      .transform((value) => value ?? null),
    per100: per100Schema,
  })
  .strict();

const gramsSchema = z.number().finite().positive().max(MAX_ITEM_GRAMS);

const itemSchema = z.union([
  z.object({ ref: foodRefSchema, grams: gramsSchema, basis: z.enum(['grams', 'portion']) }).strict(),
  z.object({ name, nutrients: nutrientsSchema(MAX_MANUAL_KCAL, MAX_ITEM_GRAMS) }).strict(),
]);

export const mealSchema = z
  .object({
    localDate: localDateSchema,
    slot: z.enum(MEAL_SLOTS),
    items: z.array(itemSchema).min(1).max(MAX_MEAL_ITEMS),
  })
  .strict();

export const mealItemPatchSchema = z.object({ grams: gramsSchema }).strict();

const libraryName = z.string().trim().min(1).max(MEAL_LIBRARY_LIMITS.nameChars);
const libraryGrams = z.number().finite().min(MEAL_LIBRARY_LIMITS.minGrams).max(MEAL_LIBRARY_LIMITS.maxCookedWeightG);

export const recipeSchema = z
  .object({
    name: libraryName,
    servings: z.number().finite().min(MEAL_LIBRARY_LIMITS.minServings).max(MEAL_LIBRARY_LIMITS.maxServings),
    cookedWeightG: libraryGrams.nullish().transform((value) => value ?? null),
    items: z
      .array(z.object({ ref: foodRefSchema, grams: libraryGrams }).strict())
      .min(1)
      .max(MEAL_LIBRARY_LIMITS.recipeItems),
  })
  .strict();

const slotOfDay = { localDate: localDateSchema, slot: z.enum(MEAL_SLOTS) };
export const savedMealSchema = z.object({ name: libraryName, ...slotOfDay }).strict();
export const savedMealLogSchema = z.object(slotOfDay).strict();

export const mealTextSchema = z.object({ text: z.string().max(MEAL_TEXT_MAX_CHARS) }).strict();
