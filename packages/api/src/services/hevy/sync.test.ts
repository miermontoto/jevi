// sync de hevy contra el hevy falso: backfill priorizado y perezoso, eventos con last write wins y lápidas, fail
// closed ante formas desconocidas, refresh con mutex y rotación, e invalid_grant → conexión rota
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { JobContext } from '@platform/observability';
import { and, eq } from 'drizzle-orm';
import { getDb } from '../../db/connection.js';
import { hevyConnection, hevyRoutine, hevyStaleWeek, hevyTemplate, hevyWorkout, weightEntry } from '../../db/schema.js';
import { getHevyConnection, listDueHevyConnections, saveHevyLink } from '../../queries/hevy.js';
import { hevyTestEnv, testUser } from '../../testing/hevy-env.js';
import { makeWorkout } from '../../testing/fake-hevy.js';
import { HEVY_BACKFILL_PRIORITY_MS, HEVY_EVENTS_OVERLAP_MS, HEVY_LIST_MAX_PAGES, HEVY_PAGE_SIZE, HEVY_POLL } from '../../constants.js';
import { HevyConfigError, HevyInvalidGrantError, HevyShapeError, requestHevyTokens } from './client.js';
import { linkHevyAccount } from './connect.js';
import { hevySyncIdle, pollHevy, syncHevy } from './sync.js';
import { hevyAccessToken, hevyApiFor, HevyNotConnectedError, sealHevyTokens } from './tokens.js';

const { fake, cleanup } = hevyTestEnv('jevi-hevy-sync-');
after(cleanup);

const DAY = 86_400_000;
const now = Date.now();
const db = () => getDb();

const workoutsOf = (userId: number) => db().select().from(hevyWorkout).where(eq(hevyWorkout.userId, userId)).all();
const workoutOf = (userId: number, id: string) =>
  db().select().from(hevyWorkout).where(and(eq(hevyWorkout.userId, userId), eq(hevyWorkout.id, id))).get();
const expireLocally = (userId: number) => db().update(hevyConnection).set({ expiresAt: new Date(0) }).where(eq(hevyConnection.userId, userId)).run();

// titular enlazado a una cuenta falsa con historial, backfill incluido
async function linked(sub: string, hevyUser: string, seed: (id: string) => void = () => undefined) {
  fake.addUser(hevyUser);
  seed(hevyUser);
  const { userId } = testUser(sub);
  assert.equal(await linkHevyAccount(userId, fake.code(hevyUser), false), 'connected');
  await hevySyncIdle();
  return userId;
}

test('backfill: primero las 12 semanas recientes, luego el resto por páginas de 10', async () => {
  // 15 entrenos en las últimas 12 semanas y 20 más viejos; 25 pesos semanales
  const recent = Array.from({ length: 15 }, (_, i) => makeWorkout(`r${i}`, now - (i + 1) * 5 * DAY));
  const old = Array.from({ length: 20 }, (_, i) => makeWorkout(`o${i}`, now - HEVY_BACKFILL_PRIORITY_MS - (i + 1) * 7 * DAY, { templates: ['DEADLIFT'] }));
  const userId = await linked('backfill-sub', 'h-backfill', (id) => {
    [...recent, ...old].forEach((workout) => fake.putWorkout(id, workout));
    fake.setMeasurements(
      id,
      Array.from({ length: 25 }, (_, i) => ({ date: new Date(now - i * 7 * DAY).toISOString().slice(0, 10), weight_kg: 80 - i / 10, fat_percent: i % 2 ? 15 : null })),
    );
    fake.setRoutines(id, [{ id: 'rt1', title: 'push', updated_at: new Date(now).toISOString(), exercises: [{ index: 0, title: 'row', exercise_template_id: 'ROW', sets: [] }] }]);
  });

  // páginas 1 (10 recientes) y 2 (5 recientes + 5 viejos: pasa la frontera y para)
  const conn = getHevyConnection(userId)!;
  assert.equal(workoutsOf(userId).length, 20);
  assert.equal(conn.workoutsPage, 3);
  assert.ok(conn.eventsWatermark && conn.lastSyncAt);
  assert.equal(fake.calls.filter((call) => call.includes('/v1/workouts?')).every((call) => call.includes('pageSize=10')), true);
  assert.equal(db().select().from(weightEntry).where(eq(weightEntry.userId, userId)).all().length, 20);
  assert.ok(db().select().from(weightEntry).where(eq(weightEntry.userId, userId)).all().every((w) => w.source === 'hevy' && w.hevyDerived));
  assert.equal(db().select().from(hevyRoutine).where(eq(hevyRoutine.userId, userId)).all().length, 1);
  // plantillas solo las referenciadas: las de los entrenos y la de la rutina
  assert.deepEqual(db().select({ id: hevyTemplate.id }).from(hevyTemplate).where(eq(hevyTemplate.userId, userId)).all().map((t) => t.id).sort(), ['BENCH', 'DEADLIFT', 'ROW', 'SQUAT']);
  assert.ok(db().select().from(hevyStaleWeek).where(eq(hevyStaleWeek.userId, userId)).all().length > 0);

  // el siguiente sondeo sigue el backfill perezoso hasta el final
  await syncHevy(userId);
  assert.equal(workoutsOf(userId).length, 35);
  assert.equal(db().select().from(weightEntry).where(eq(weightEntry.userId, userId)).all().length, 25);
  const done = getHevyConnection(userId)!;
  assert.deepEqual([done.workoutsPage, done.measurementsPage], [null, null]);
});

test('eventos desde watermark − 10 min: last write wins, lápidas y semanas marcadas', async () => {
  const base = [makeWorkout('e1', now - 3 * DAY), makeWorkout('e2', now - 2 * DAY), makeWorkout('e3', now - DAY)];
  const userId = await linked('events-sub', 'h-events', (id) => base.forEach((workout) => fake.putWorkout(id, workout)));
  const watermark = getHevyConnection(userId)!.eventsWatermark!;
  db().delete(hevyStaleWeek).where(eq(hevyStaleWeek.userId, userId)).run();
  const later = now + 60_000;

  fake.putWorkout('h-events', makeWorkout('e1', now - 3 * DAY, { updatedMs: later, title: 'editado' }));
  fake.deleteWorkout('h-events', 'e2', later);
  // un evento viejo de e3 no pisa lo guardado, ni uno viejo de e2 resucita la lápida
  fake.pushEvent('h-events', { type: 'updated', workout: makeWorkout('e3', now - DAY, { updatedMs: now - 10 * DAY, title: 'viejo' }) }, later);
  fake.pushEvent('h-events', { type: 'updated', workout: makeWorkout('e2', now - 2 * DAY, { updatedMs: later - 1_000, title: 'zombi' }) }, later);

  await syncHevy(userId);
  const since = new Date(watermark.getTime() - HEVY_EVENTS_OVERLAP_MS).toISOString();
  assert.ok(fake.calls.some((call) => call.includes('/v1/workouts/events?') && call.includes(`since=${encodeURIComponent(since)}`)));
  assert.equal(workoutOf(userId, 'e1')?.title, 'editado');
  const tomb = workoutOf(userId, 'e2')!;
  assert.ok(tomb.deletedAt && tomb.payloadJson === null && tomb.title === null);
  assert.equal(workoutOf(userId, 'e3')?.title, 'workout e3');
  assert.ok(getHevyConnection(userId)!.eventsWatermark! > watermark);
  assert.ok(db().select().from(hevyStaleWeek).where(eq(hevyStaleWeek.userId, userId)).all().length > 0);
});

test('una forma desconocida en el feed aborta el lote entero y el watermark no se mueve', async () => {
  const userId = await linked('shape-sub', 'h-shape', (id) => fake.putWorkout(id, makeWorkout('s1', now - DAY)));
  const watermark = getHevyConnection(userId)!.eventsWatermark;
  const later = now + 60_000;
  fake.putWorkout('h-shape', makeWorkout('s1', now - DAY, { updatedMs: later, title: 'no debe entrar' }));
  fake.pushEvent('h-shape', { type: 'merged', ids: ['s1'] }, later);

  await assert.rejects(syncHevy(userId), HevyShapeError);
  assert.equal(workoutOf(userId, 's1')?.title, 'workout s1');
  assert.deepEqual(getHevyConnection(userId)!.eventsWatermark, watermark);
});

test('refresh bajo mutex: llamadas concurrentes con el token caducado refrescan una vez y rotan el refresh token', async () => {
  const userId = await linked('refresh-sub', 'h-refresh');
  const before = getHevyConnection(userId)!.refreshEnc;
  fake.state.tokenDelayMs = 50;
  const refreshes = fake.state.refreshCalls;

  // caducado en local: refresca la primera llamada y las demás esperan ese mismo refresh
  expireLocally(userId);
  const api = hevyApiFor(userId, 'h-refresh');
  await Promise.all(Array.from({ length: 6 }, () => api.workouts(1)));
  assert.equal(fake.state.refreshCalls - refreshes, 1);
  assert.notEqual(getHevyConnection(userId)!.refreshEnc, before);

  // rechazado en hevy (401) con el local aún vigente: un refresh para todas y reintento
  fake.expireAccessTokens();
  await Promise.all(Array.from({ length: 6 }, () => hevyApiFor(userId, 'h-refresh').workouts(1)));
  assert.equal(fake.state.refreshCalls - refreshes, 2);
  fake.state.tokenDelayMs = 0;
});

test('invalid_grant deja la conexión rota y la sync no vuelve a llamar a hevy', async () => {
  const userId = await linked('broken-sub', 'h-broken');
  fake.revokeRefreshTokens();
  expireLocally(userId);
  await assert.rejects(hevyAccessToken(userId, 'h-broken'), HevyInvalidGrantError);
  assert.equal(getHevyConnection(userId)!.status, 'broken');
  const calls = fake.calls.length;
  await syncHevy(userId);
  assert.equal(fake.calls.length, calls);
});

test('un secreto de cliente rechazado no rompe conexiones: el tick se corta con un error de configuración', async () => {
  const first = await linked('config-a', 'h-config-a');
  const second = await linked('config-b', 'h-config-b');
  fake.state.clientSecret = 'rotado en el portal de hevy';
  [first, second].forEach((userId) => db().update(hevyConnection).set({ expiresAt: new Date(0), lastSyncAt: new Date(0) }).where(eq(hevyConnection.userId, userId)).run());
  const tokenCalls = fake.count('POST /hevy.com/api/token');
  const failures: unknown[] = [];
  await pollHevy({ span: { setAttribute: () => undefined }, fail: (err: unknown) => failures.push(err), nextIn: () => undefined } as unknown as JobContext);
  fake.state.clientSecret = null;

  assert.equal(failures.length, 1);
  assert.ok(failures[0] instanceof HevyConfigError);
  assert.equal(fake.count('POST /hevy.com/api/token') - tokenCalls, 1, 'el primer rechazo corta el tick');
  assert.deepEqual([getHevyConnection(first)!.status, getHevyConnection(second)!.status], ['active', 'active']);
});

test('un refresh en vuelo del enlace anterior no rompe ni alimenta al nuevo', async () => {
  const userId = await linked('race-sub', 'h-race-old');
  fake.addUser('h-race-new');
  fake.revokeRefreshTokens();
  const fresh = await requestHevyTokens({ grant_type: 'authorization_code', code: fake.code('h-race-new') });
  expireLocally(userId);
  fake.state.tokenDelayMs = 50;
  const oldRefresh = hevyAccessToken(userId, 'h-race-old');

  // mientras el refresh viejo espera a hevy, el titular se re-enlaza a otra cuenta
  saveHevyLink(userId, { hevyUserId: 'h-race-new', username: null, scopes: '', ...sealHevyTokens(userId, fresh) });
  assert.equal(await hevyAccessToken(userId, 'h-race-new'), fresh.access_token);
  await assert.rejects(oldRefresh, HevyInvalidGrantError);
  fake.state.tokenDelayMs = 0;

  const conn = getHevyConnection(userId)!;
  assert.deepEqual([conn.hevyUserId, conn.status], ['h-race-new', 'active']);
  assert.equal(await hevyAccessToken(userId, 'h-race-new'), fresh.access_token);
  await assert.rejects(hevyAccessToken(userId, 'h-race-old'), HevyNotConnectedError);
});

test('un page_count inflado no hace iterar: una página vacía es el final de cada listado', async () => {
  fake.state.inflatedPageCount = 5_000;
  const calls = fake.calls.length;
  const userId = await linked('inflated-sub', 'h-inflated', (id) => [1, 2, 3].forEach((i) => fake.putWorkout(id, makeWorkout(`in${i}`, now - i * DAY))));
  await syncHevy(userId);
  fake.state.inflatedPageCount = null;

  const conn = getHevyConnection(userId)!;
  assert.deepEqual([conn.workoutsPage, conn.measurementsPage, conn.eventsPage], [null, null, null]);
  assert.equal(workoutsOf(userId).length, 3);
  const listings = fake.calls.slice(calls).filter((call) => /\/v1\/(workouts|workouts\/events|routines|body_measurements)\?/.test(call));
  assert.ok(listings.length <= 8, `${listings.length} páginas pedidas`);
  assert.ok(listings.every((call) => /page=[12]&/.test(call)));
});

test('eventos que no caben en una pasada siguen en la siguiente sin mover el watermark hasta acabar', async () => {
  const userId = await linked('overflow-sub', 'h-overflow');
  const watermark = getHevyConnection(userId)!.eventsWatermark!;
  const total = HEVY_LIST_MAX_PAGES * HEVY_PAGE_SIZE + 5;
  Array.from({ length: total }, (_, i) => fake.putWorkout('h-overflow', makeWorkout(`ov${i}`, now - DAY, { updatedMs: Date.now() + i })));
  const routineCalls = fake.count('GET /api.hevyapp.com/v1/routines');

  await syncHevy(userId);
  const midway = getHevyConnection(userId)!;
  assert.deepEqual(midway.eventsWatermark, watermark, 'el watermark espera al final del recorrido');
  assert.equal(midway.eventsPage, HEVY_LIST_MAX_PAGES + 1);
  assert.ok(midway.eventsWalkAt && midway.eventsWalkAt > watermark);
  assert.equal(workoutsOf(userId).length, HEVY_LIST_MAX_PAGES * HEVY_PAGE_SIZE);
  assert.deepEqual(listDueHevyConnections(Date.now(), HEVY_POLL).includes(userId), true, 'sigue en el siguiente tick');

  await syncHevy(userId);
  const done = getHevyConnection(userId)!;
  assert.deepEqual([done.eventsPage, done.eventsWalkAt], [null, null]);
  assert.deepEqual(done.eventsWatermark, midway.eventsWalkAt);
  assert.equal(workoutsOf(userId).length, total);
  assert.equal(fake.count('GET /api.hevyapp.com/v1/routines'), routineCalls, 'las rutinas no se releen en cada sondeo');
});
