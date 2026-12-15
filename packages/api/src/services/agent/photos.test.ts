// el almacén de fotos de comida: retirar un consentimiento borra solo los blobs de las fotos del titular que ya no
// cita nadie (el resto del almacén es del barrido), un borrado de blob nunca se cruza con una subida de los mismos
// bytes (el sha ya visto sin citar no se borra cuando otra fila acaba de citarlo) y una propuesta que nadie toca
// caduca, así que su foto no se queda para siempre
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createBlobStore, type PreparedImage } from '@platform/media';
import { eq } from 'drizzle-orm';
import { AI_PROCESSING_CONSENT, type MealProposal } from '@jevi/contracts';
import { config } from '../../config.js';
import { getDb } from '../../db/connection.js';
import { mealEstimate } from '../../db/schema.js';
import { createMealEstimate, expireStaleMealEstimates, getMealEstimate, saveMealProposal } from '../../queries/meal-estimates.js';
import { listMealPhotos } from '../../queries/meal-photos.js';
import { PHOTO } from '../../testing/agent-env.js';
import { testUser } from '../../testing/hevy-env.js';
import { nutritionTestEnv } from '../../testing/nutrition-env.js';
import { withdrawUserConsent } from '../consents.js';
import { MealPhotoStore, mealPhotos, prepareMealPhoto } from './photos.js';
import { MEAL_ESTIMATE_STALE_MS, MEAL_PHOTO } from '../../constants.js';

const { cleanup } = nutritionTestEnv('jevi-photos-');
after(cleanup);

// lo que tarda de sobra una subida sin turnos (una fila y un stat): con turnos, sigue esperando al borrado
const RACE_WAIT_MS = 50;

const estimateOf = (userId: number) => createMealEstimate(userId, { localDate: '2026-12-14', slot: 'lunch', input: 'photo', inputText: null }).id;
// una foto con otros bytes (el almacén no vuelve a mirarlos): su propio blob
const imageOf = (bytes: number[]): PreparedImage => ({ ...prepareMealPhoto(PHOTO.bytes), bytes: Buffer.from(bytes), sha256: createHash('sha256').update(Buffer.from(bytes)).digest('hex') });

test('retirar un consentimiento borra los blobs de las fotos del titular que nadie más cita, y nada más del almacén', async () => {
  const blobs = createBlobStore({ root: config.mediaDir });
  const owner = testUser('photos-owner');
  const other = testUser('photos-other');
  const shared = prepareMealPhoto(PHOTO.bytes);
  const own = imageOf([1, 2, 3]);
  const stray = await blobs.put(new Uint8Array([4, 5, 6]));
  await mealPhotos().save(owner.userId, estimateOf(owner.userId), shared);
  await mealPhotos().save(owner.userId, estimateOf(owner.userId), own);
  await mealPhotos().save(other.userId, estimateOf(other.userId), shared);

  await withdrawUserConsent(owner.userId, AI_PROCESSING_CONSENT);
  assert.equal(await blobs.has(own.sha256), false);
  assert.equal(await blobs.has(shared.sha256), true, 'otra fila lo cita');
  assert.equal(await blobs.has(stray), true, 'el resto del almacén es del barrido');
  await mealPhotos().sweep(Date.now());
  assert.deepEqual([await blobs.has(stray), await blobs.has(shared.sha256)], [false, true]);
});

test('un borrado de blob y una subida con los mismos bytes no se cruzan: el blob que se acaba de citar sigue', async () => {
  const real = createBlobStore({ root: join(config.mediaDir, '..', 'race-media') });
  const user = testUser('photos-race');
  const image = imageOf([7, 8, 9]);
  await real.put(image.bytes);
  let upload: Promise<void> | null = null;
  // la subida llega cuando el barrido ya vio el sha sin citar y va a borrarlo
  const store: MealPhotoStore = new MealPhotoStore({
    ...real,
    delete: async (sha) => {
      upload ??= store.save(user.userId, estimateOf(user.userId), image);
      await Promise.race([upload, delay(RACE_WAIT_MS)]);
      return real.delete(sha);
    },
  });
  await store.sweep(Date.now());
  await upload;
  assert.equal(await real.has(image.sha256), true);
});

test('una propuesta que nadie confirma ni descarta caduca a los 7 días y su foto se borra 30 días después', async () => {
  const user = testUser('photos-stale');
  const now = Date.now();
  const EMPTY: MealProposal = { items: [], totals: { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null }, question: null, warnings: [] };
  const proposed = (photo: number[], touchedAt: number) => {
    const id = estimateOf(user.userId);
    saveMealProposal(user.userId, id, EMPTY, { model: null, provider: null });
    getDb().update(mealEstimate).set({ updatedAt: new Date(touchedAt) }).where(eq(mealEstimate.id, id)).run();
    return { id, photo: mealPhotos().save(user.userId, id, imageOf(photo)) };
  };
  const stale = proposed([10, 11], now - MEAL_ESTIMATE_STALE_MS - 60_000);
  const fresh = proposed([12, 13], now - MEAL_ESTIMATE_STALE_MS + 60_000);
  await Promise.all([stale.photo, fresh.photo]);

  assert.equal(expireStaleMealEstimates(new Date(now - MEAL_ESTIMATE_STALE_MS), new Date(now)), 1);
  assert.deepEqual([getMealEstimate(user.userId, stale.id)!.status, getMealEstimate(user.userId, fresh.id)!.status], ['expired', 'proposed']);
  await mealPhotos().sweep(now + MEAL_PHOTO.retentionMs - 60_000);
  assert.equal(listMealPhotos(user.userId, stale.id).length, 1, 'la retención cuenta desde que caducó');
  await mealPhotos().sweep(now + MEAL_PHOTO.retentionMs + 60_000);
  assert.deepEqual([listMealPhotos(user.userId, stale.id).length, listMealPhotos(user.userId, fresh.id).length], [0, 1]);
});
