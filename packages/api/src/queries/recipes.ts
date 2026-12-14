// recetas del titular con sus ingredientes (la foto de nutrientes de cada línea al guardarla). la búsqueda es un like
// sin acentos por término, como la de los alimentos propios
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import type { FoodRef, FoodSource, Nutrients } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { recipe, recipeItem, type RecipeItemRow, type RecipeRow } from '../db/schema.js';

export interface NewRecipe {
  name: string;
  servings: number;
  cookedWeightG: number | null;
}

export interface NewRecipeItem {
  foodRef: FoodRef;
  source: FoodSource;
  name: string;
  brand: string | null;
  grams: number;
  nutrients: Nutrients;
}

export interface RecipeWithItems {
  recipe: RecipeRow;
  items: RecipeItemRow[];
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

// los ingredientes de esas recetas, en el orden en que se añadieron
function withItems(userId: number, recipes: readonly RecipeRow[]): RecipeWithItems[] {
  const ids = recipes.map((row) => row.id);
  const items = ids.length
    ? getDb()
        .select()
        .from(recipeItem)
        .where(and(eq(recipeItem.userId, userId), inArray(recipeItem.recipeId, ids)))
        .orderBy(asc(recipeItem.id))
        .all()
    : [];
  return recipes.map((row) => ({ recipe: row, items: items.filter((item) => item.recipeId === row.id) }));
}

function insertItems(userId: number, tx: Tx, recipeId: number, items: readonly NewRecipeItem[]): void {
  tx.insert(recipeItem)
    .values(items.map(({ nutrients, ...item }) => ({ userId, recipeId, ...item, ...nutrients })))
    .run();
}

export const listRecipes = (userId: number): RecipeWithItems[] =>
  withItems(userId, getDb().select().from(recipe).where(eq(recipe.userId, userId)).orderBy(asc(recipe.name)).all());

export const countRecipes = (userId: number): number => getDb().select({ n: count() }).from(recipe).where(eq(recipe.userId, userId)).get()?.n ?? 0;

/** términos ya plegados: todos deben aparecer en el nombre */
export const searchRecipes = (userId: number, terms: readonly string[], limit: number): RecipeWithItems[] =>
  withItems(
    userId,
    getDb()
      .select()
      .from(recipe)
      .where(and(eq(recipe.userId, userId), ...terms.map((term) => sql`unaccent(${recipe.name}) like ${`%${term}%`}`)))
      .orderBy(asc(recipe.name))
      .limit(limit)
      .all(),
  );

export function getRecipe(userId: number, id: number): RecipeWithItems | null {
  const row = getDb().select().from(recipe).where(and(eq(recipe.userId, userId), eq(recipe.id, id))).get();
  return row ? withItems(userId, [row])[0]! : null;
}

export const createRecipe = (userId: number, input: NewRecipe, items: readonly NewRecipeItem[]): number =>
  getDb().transaction((tx) => {
    const now = new Date();
    const { id } = tx
      .insert(recipe)
      .values({ userId, ...input, createdAt: now, updatedAt: now })
      .returning({ id: recipe.id })
      .get();
    insertItems(userId, tx, id, items);
    return id;
  });

// los ingredientes se reemplazan enteros; false si no es del titular
export const updateRecipe = (userId: number, id: number, input: NewRecipe, items: readonly NewRecipeItem[]): boolean =>
  getDb().transaction((tx) => {
    const updated = tx
      .update(recipe)
      .set({ ...input, updatedAt: new Date() })
      .where(and(eq(recipe.userId, userId), eq(recipe.id, id)))
      .run().changes;
    if (!updated) return false;
    tx.delete(recipeItem).where(and(eq(recipeItem.userId, userId), eq(recipeItem.recipeId, id))).run();
    insertItems(userId, tx, id, items);
    return true;
  });

// sus ingredientes caen en cascada; lo ya registrado con ella guarda su foto
export const deleteRecipe = (userId: number, id: number): boolean =>
  getDb().delete(recipe).where(and(eq(recipe.userId, userId), eq(recipe.id, id))).run().changes > 0;
