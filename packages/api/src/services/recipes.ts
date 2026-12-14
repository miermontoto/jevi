// recetas: cada ingrediente se resuelve a su ficha (otra receta no vale) y se guarda con la foto de sus nutrientes
// para esos gramos, como una línea de comida. la receta se registra luego por /api/meals como un alimento más
// (recipe:<id>), con sus nutrientes por 100 g y su ración calculados en código (recipeNutrition)
import {
  foodRef,
  GRAMS_PER_100,
  MEAL_LIBRARY_LIMITS,
  parseFoodRef,
  pickNutrients,
  recipeNutrition,
  scaleNutrients,
  type FoodRef,
  type Locale,
  type Recipe,
  type RecipeInput,
  type RecipeItemView,
} from '@jevi/contracts';
import { countRecipes, createRecipe, getRecipe, updateRecipe, type NewRecipe, type NewRecipeItem, type RecipeWithItems } from '../queries/recipes.js';
import { getFood } from './foods.js';

export type RecipeError = 'unknown_food' | 'library_full';
const RECIPE_SOURCE = 'recipe';

export function recipeView({ recipe, items }: RecipeWithItems): Recipe {
  const views = items.map(
    (item): RecipeItemView => ({ ref: item.foodRef as FoodRef, source: item.source, name: item.name, brand: item.brand, grams: item.grams, nutrients: pickNutrients(item) }),
  );
  return {
    id: recipe.id,
    ref: foodRef(RECIPE_SOURCE, recipe.id),
    name: recipe.name,
    servings: recipe.servings,
    cookedWeightG: recipe.cookedWeightG,
    items: views,
    ...recipeNutrition(views, recipe.servings, recipe.cookedWeightG),
  };
}

function resolveRecipe(userId: number, input: RecipeInput, locale: Locale): { recipe: NewRecipe; items: NewRecipeItem[] } | null {
  const items = input.items.map((item): NewRecipeItem | null => {
    const food = parseFoodRef(item.ref)?.source === RECIPE_SOURCE ? null : getFood(userId, item.ref, locale);
    return food && { foodRef: food.ref, source: food.source, name: food.name, brand: food.brand, grams: item.grams, nutrients: scaleNutrients(food.per100, item.grams / GRAMS_PER_100) };
  });
  if (items.some((item) => item === null)) return null;
  return { recipe: { name: input.name, servings: input.servings, cookedWeightG: input.cookedWeightG ?? null }, items: items as NewRecipeItem[] };
}

/** crea (id null) o reemplaza una receta; null si `id` no es suya */
export function saveRecipe(userId: number, id: number | null, input: RecipeInput, locale: Locale): Recipe | { error: RecipeError } | null {
  if (id === null && countRecipes(userId) >= MEAL_LIBRARY_LIMITS.recipes) return { error: 'library_full' };
  const resolved = resolveRecipe(userId, input, locale);
  if (!resolved) return { error: 'unknown_food' };
  const saved = id === null ? createRecipe(userId, resolved.recipe, resolved.items) : updateRecipe(userId, id, resolved.recipe, resolved.items) && id;
  const row = saved ? getRecipe(userId, saved) : null;
  return row && recipeView(row);
}
