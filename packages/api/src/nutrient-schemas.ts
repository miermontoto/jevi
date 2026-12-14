// nutrientes válidos (por 100 g o de una línea): finitos, no negativos y con tope. los comparten la validación de las
// rutas (nutrition-schemas.ts) y los servicios que calculan nutrientes (el por 100 g de una receta). un opcional que
// falte llega como null
import { z } from 'zod';
import { GRAMS_PER_100, MAX_KCAL_PER_100G, type Nutrients } from '@jevi/contracts';

const amount = (max: number) => z.number().finite().min(0).max(max);
const optionalAmount = (max: number) =>
  amount(max)
    .nullish()
    .transform((value) => value ?? null);

export const nutrientsSchema = (maxKcal: number, maxGrams: number): z.ZodType<Nutrients, z.ZodTypeDef, unknown> =>
  z
    .object({
      kcal: amount(maxKcal),
      protein: amount(maxGrams),
      carbs: amount(maxGrams),
      fat: amount(maxGrams),
      fiber: optionalAmount(maxGrams),
      sugars: optionalAmount(maxGrams),
      satFat: optionalAmount(maxGrams),
      salt: optionalAmount(maxGrams),
      alcohol: optionalAmount(maxGrams),
    })
    .strict();

/** por 100 g: lo que acepta un alimento propio y lo que puede salir de una receta */
export const per100Schema = nutrientsSchema(MAX_KCAL_PER_100G, GRAMS_PER_100);
