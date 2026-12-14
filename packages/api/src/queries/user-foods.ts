// alimentos propios del titular (por 100 g). la búsqueda de texto es un like sin acentos por término: son pocos por
// titular (MEAL_LIBRARY_LIMITS.userFoods) y no merecen fts. el nombre exacto va por índice (name_key = aliasKey)
import { and, asc, count, desc, eq, ne, sql } from 'drizzle-orm';
import type { UserFoodInput } from '@jevi/contracts';
import { aliasKey } from '@jevi/foods/schema';
import { getDb } from '../db/connection.js';
import { userFood, type UserFoodRow } from '../db/schema.js';

// el titular ya tiene otro alimento con ese código de barras
export class DuplicateEanError extends Error {}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

const columnsOf = (input: UserFoodInput) => ({
  name: input.name,
  nameKey: aliasKey(input.name),
  brand: input.brand ?? null,
  ean: input.ean ?? null,
  servingG: input.servingG ?? null,
  ...input.per100,
});

function assertFreeEan(userId: number, tx: Tx, ean: string | null | undefined, exceptId = 0): void {
  if (!ean) return;
  const taken = tx
    .select({ id: userFood.id })
    .from(userFood)
    .where(and(eq(userFood.userId, userId), eq(userFood.ean, ean), ne(userFood.id, exceptId)))
    .get();
  if (taken) throw new DuplicateEanError();
}

export const listUserFoods = (userId: number): UserFoodRow[] =>
  getDb().select().from(userFood).where(eq(userFood.userId, userId)).orderBy(asc(userFood.name)).all();

/** términos ya plegados (sin acentos, minúsculas, solo letras y dígitos): todos deben aparecer en nombre o marca */
export const searchUserFoods = (userId: number, terms: readonly string[], limit: number): UserFoodRow[] =>
  getDb()
    .select()
    .from(userFood)
    .where(and(eq(userFood.userId, userId), ...terms.map((term) => sql`unaccent(${userFood.name} || ' ' || coalesce(${userFood.brand}, '')) like ${`%${term}%`}`)))
    .orderBy(asc(userFood.name))
    .limit(limit)
    .all();

export const countUserFoods = (userId: number): number => getDb().select({ n: count() }).from(userFood).where(eq(userFood.userId, userId)).get()?.n ?? 0;

/** el alimento propio con ese nombre exacto (su aliasKey); con varios, el último editado */
export const findUserFoodByKey = (userId: number, key: string): UserFoodRow | null =>
  getDb()
    .select()
    .from(userFood)
    .where(and(eq(userFood.userId, userId), eq(userFood.nameKey, key)))
    .orderBy(desc(userFood.updatedAt))
    .limit(1)
    .get() ?? null;

export const getUserFood = (userId: number, id: number): UserFoodRow | null =>
  getDb().select().from(userFood).where(and(eq(userFood.userId, userId), eq(userFood.id, id))).get() ?? null;

export const findUserFoodByEan = (userId: number, ean: string): UserFoodRow | null =>
  getDb().select().from(userFood).where(and(eq(userFood.userId, userId), eq(userFood.ean, ean))).get() ?? null;

export const createUserFood = (userId: number, input: UserFoodInput): UserFoodRow =>
  getDb().transaction((tx) => {
    assertFreeEan(userId, tx, input.ean);
    const now = new Date();
    return tx.insert(userFood).values({ userId, ...columnsOf(input), createdAt: now, updatedAt: now }).returning().get();
  });

export const updateUserFood = (userId: number, id: number, input: UserFoodInput): UserFoodRow | null =>
  getDb().transaction((tx) => {
    assertFreeEan(userId, tx, input.ean, id);
    return (
      tx
        .update(userFood)
        .set({ ...columnsOf(input), updatedAt: new Date() })
        .where(and(eq(userFood.userId, userId), eq(userFood.id, id)))
        .returning()
        .get() ?? null
    );
  });

export const deleteUserFood = (userId: number, id: number): boolean =>
  getDb().delete(userFood).where(and(eq(userFood.userId, userId), eq(userFood.id, id))).run().changes > 0;
