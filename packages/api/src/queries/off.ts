// caché de open food facts y búsquedas pendientes: datos públicos de producto, sin titular (la caché es de todos y
// nunca dice quién ni cuándo escaneó). guardar un producto cierra su pendiente en la misma transacción. aparte, por
// titular, qué productos de la caché puede ver (off_seen o una línea registrada con él)
import { and, asc, eq, lte } from 'drizzle-orm';
import { foodRef } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { mealItem, offPending, offProduct, offSeen, type OffProductData, type OffProductRow } from '../db/schema.js';
import type { OffProductStatus } from '../constants.js';

export const getOffProduct = (ean: string): OffProductRow | null => getDb().select().from(offProduct).where(eq(offProduct.ean, ean)).get() ?? null;

export const saveOffProduct = (ean: string, status: OffProductStatus, data: OffProductData | null, fetchedAt: Date): void =>
  getDb().transaction((tx) => {
    tx.insert(offProduct)
      .values({ ean, status, data, fetchedAt })
      .onConflictDoUpdate({ target: offProduct.ean, set: { status, data, fetchedAt } })
      .run();
    tx.delete(offPending).where(eq(offPending.ean, ean)).run();
  });

// una búsqueda ya pendiente no se duplica ni se adelanta
export const enqueueOffLookup = (ean: string, nextAt: Date): void => {
  getDb().insert(offPending).values({ ean, nextAt }).onConflictDoNothing().run();
};

export const listDueOffLookups = (now: Date, limit: number) =>
  getDb().select().from(offPending).where(lte(offPending.nextAt, now)).orderBy(asc(offPending.nextAt)).limit(limit).all();

export const rescheduleOffLookup = (ean: string, attempts: number, nextAt: Date): void => {
  getDb().update(offPending).set({ attempts, nextAt }).where(eq(offPending.ean, ean)).run();
};

export const dropOffLookup = (ean: string): void => {
  getDb().delete(offPending).where(eq(offPending.ean, ean)).run();
};

// el titular obtuvo el producto al buscar su código o lo registró: solo entonces resuelve su ficha y lo repite gratis
export const hasSeenOffProduct = (userId: number, ean: string): boolean =>
  Boolean(
    getDb()
      .select({ ean: offSeen.ean })
      .from(offSeen)
      .where(and(eq(offSeen.userId, userId), eq(offSeen.ean, ean)))
      .get() ??
      getDb()
        .select({ id: mealItem.id })
        .from(mealItem)
        .where(and(eq(mealItem.userId, userId), eq(mealItem.foodRef, foodRef('off', ean))))
        .get(),
  );

export const markOffSeen = (userId: number, ean: string): void => {
  getDb().insert(offSeen).values({ userId, ean, firstSeenAt: new Date() }).onConflictDoNothing().run();
};
