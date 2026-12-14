// recetas, comidas guardadas y el texto de una comida: lo que el titular reutiliza para registrar más rápido. una
// receta es un alimento más (recipe:<id>) que se registra por raciones; sus nutrientes salen en código de la foto de
// cada ingrediente
import { GRAMS_PER_100, scaleNutrients, sumNutrients, type FoodHit, type FoodRef, type FoodSource, type MealItemView, type MealSlot, type Nutrients } from './nutrition.js';

export const MEAL_LIBRARY_LIMITS = {
  nameChars: 120,
  recipeItems: 50,
  // por debajo, una ración o unos gramos minúsculos disparan el por 100 g (y un denormal lo vuelve infinito)
  minServings: 0.1,
  maxServings: 100,
  minGrams: 1,
  maxCookedWeightG: 50_000,
  // por titular
  recipes: 200,
  savedMeals: 100,
  userFoods: 1_000,
} as const;

// códigos de error (cuerpo { error }) que la web distingue
export const MEAL_LIBRARY_ERRORS = {
  libraryFull: 'library_full',
  // ese momento del día tiene más líneas de las que caben en una comida
  tooManyItems: 'too_many_items',
} as const;

export interface RecipeItemInput {
  ref: FoodRef;
  // en crudo, tal como entra en la receta
  grams: number;
}

export interface RecipeInput {
  name: string;
  servings: number;
  // el peso final si se pesó (la cocción pierde o gana agua); sin él, la suma de los ingredientes
  cookedWeightG?: number | null;
  items: RecipeItemInput[];
}

export interface RecipeItemView {
  ref: FoodRef;
  source: FoodSource;
  name: string;
  brand: string | null;
  grams: number;
  // de la línea entera
  nutrients: Nutrients;
}

export interface RecipeNutrition {
  totals: Nutrients;
  weightG: number;
  servingG: number;
  per100: Nutrients;
  perServing: Nutrients;
}

export interface Recipe extends RecipeNutrition {
  id: number;
  ref: FoodRef;
  name: string;
  servings: number;
  cookedWeightG: number | null;
  items: RecipeItemView[];
}

export interface RecipesResponse {
  recipes: Recipe[];
}

/** nutrientes de una receta: el total de sus líneas repartido por su peso (el cocinado si se pesó) y por ración */
export function recipeNutrition(items: readonly Pick<RecipeItemView, 'grams' | 'nutrients'>[], servings: number, cookedWeightG: number | null): RecipeNutrition {
  const totals = sumNutrients(items.map((item) => item.nutrients));
  const weightG = cookedWeightG ?? items.reduce((sum, item) => sum + item.grams, 0);
  return {
    totals,
    weightG,
    servingG: weightG / servings,
    per100: scaleNutrients(totals, weightG > 0 ? GRAMS_PER_100 / weightG : 0),
    perServing: scaleNutrients(totals, 1 / servings),
  };
}

// guarda lo registrado ese día en ese momento (las líneas con la foto de sus nutrientes)
export interface SavedMealCreateRequest {
  name: string;
  localDate: string;
  slot: MealSlot;
}

export interface SavedMeal {
  id: number;
  name: string;
  slot: MealSlot;
  items: MealItemView[];
  totals: Nutrients;
  lastUsedAt: number | null;
}

export interface SavedMealsResponse {
  meals: SavedMeal[];
}

export interface SavedMealLogRequest {
  localDate: string;
  slot: MealSlot;
}

// tope del texto de una comida: la api rechaza uno más largo y la gramática no mira más allá
export const MEAL_TEXT_MAX_CHARS = 2000;

export interface MealTextRequest {
  text: string;
}

export interface MealTextOption {
  food: FoodHit;
  // null: no se sabe (sin cantidad con unidad ni ración que la dé); el titular la teclea
  grams: number | null;
  basis: 'grams' | 'portion';
}

export interface MealTextLine {
  // el trozo tal como se escribió y lo que nombra el alimento
  text: string;
  food: string;
  // la primera opción es la del nombre exacto (un alimento propio, una receta o un alias revisado) y trae sus gramos
  resolved: boolean;
  options: MealTextOption[];
}

export interface MealTextResponse {
  lines: MealTextLine[];
}
