// las fotos de las estimaciones por titular: la fila cita el blob por su sha256 (el almacén es por contenido y
// compartido) y el barrido borra el blob que ya no cita ninguna fila. retención: 30 días desde que la estimación cerró
import { and, asc, eq, inArray, lt } from 'drizzle-orm';
import type { MealEstimateStatus } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { mealEstimate, mealPhoto, type MealPhotoRow } from '../db/schema.js';

export type NewMealPhoto = Pick<MealPhotoRow, 'estimateId' | 'n' | 'sha256' | 'mime' | 'size'>;

export const insertMealPhoto = (userId: number, photo: NewMealPhoto): void => {
  getDb()
    .insert(mealPhoto)
    .values({ userId, ...photo, createdAt: new Date() })
    .run();
};

export const listMealPhotos = (userId: number, estimateId: number): MealPhotoRow[] =>
  getDb()
    .select()
    .from(mealPhoto)
    .where(and(eq(mealPhoto.userId, userId), eq(mealPhoto.estimateId, estimateId)))
    .orderBy(asc(mealPhoto.n))
    .all();

export const deleteMealPhotos = (userId: number): number => getDb().delete(mealPhoto).where(eq(mealPhoto.userId, userId)).run().changes;

// el barrido de blobs: si alguna fila, de quien sea, cita el sha (nunca devuelve filas)
export const isMealPhotoCited = (sha256: string): boolean => getDb().select({ id: mealPhoto.id }).from(mealPhoto).where(eq(mealPhoto.sha256, sha256)).get() !== undefined;

// retención: las fotos de estimaciones cerradas antes de `before`, de todos los titulares
export const deleteExpiredMealPhotos = (closed: readonly MealEstimateStatus[], before: Date): number =>
  getDb()
    .delete(mealPhoto)
    .where(
      inArray(
        mealPhoto.estimateId,
        getDb()
          .select({ id: mealEstimate.id })
          .from(mealEstimate)
          .where(and(inArray(mealEstimate.status, [...closed]), lt(mealEstimate.updatedAt, before))),
      ),
    )
    .run().changes;
