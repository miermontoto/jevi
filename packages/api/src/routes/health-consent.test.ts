// comida y peso bajo el consentimiento de salud, como hevy: sin él, 403 { error: 'consent' } en cada ruta (la tabla
// sale de los routers: una ruta nueva entra sola) sin tocar las de cuenta; retirarlo purga lo del titular en la misma
// petición, compuesto con la purga de hevy, y lo apunta con recuentos; volver a consentir empieza de cero
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { and, count, eq } from 'drizzle-orm';
import { CONSENT_ERROR, CONSENT_VERSION, type DayLogResponse, type UserFoodsResponse, type WeightsResponse } from '@jevi/contracts';
import type { Hono } from 'hono';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import { auditLog, dayLog, deletionLedger, meal, mealItem, offSeen, userFood, weightEntry } from '../db/schema.js';
import { getOffProduct } from '../queries/off.js';
import { testUser } from '../testing/hevy-env.js';
import { FIXTURE_FOODS, nutritionTestEnv, offProduct } from '../testing/nutrition-env.js';
import { SESSION_COOKIE } from '../constants.js';
import foods from './foods.js';
import meals from './meals.js';
import weights from './weights.js';
import type { AppEnv } from '../app-env.js';

const { off, cleanup } = nutritionTestEnv('jevi-health-consent-');
after(cleanup);

const DAY = '2026-12-10';
const EAN = '8410188012092';
const MIDDLEWARE = 'ALL';
const PARAMS: Readonly<Record<string, string>> = { ':date': DAY, ':id': '1' };
// los routers de salud con su montaje en app.ts
const HEALTH_ROUTERS: readonly [string, Hono<AppEnv>][] = [
  ['/api/foods', foods],
  ['/api', meals],
  ['/api/weights', weights],
];

const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const get = (token: string, path: string) => app.request(path, { headers: cookie(token) });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });

const nutrients = (kcal: number) => ({ kcal, protein: 0, carbs: 0, fat: 0, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null });
const OWNED_TABLES = { mealItems: mealItem, meals: meal, dayLogs: dayLog, userFoods: userFood, offSeen, weights: weightEntry } as const;
const rowsOf = (userId: number) =>
  Object.fromEntries(
    Object.entries(OWNED_TABLES).map(([name, table]) => [name, getDb().select({ n: count() }).from(table).where(eq(table.userId, userId)).get()?.n ?? 0]),
  );

const gatedRoutes = HEALTH_ROUTERS.flatMap(([base, router]) =>
  router.routes
    .filter((route) => route.method !== MIDDLEWARE)
    .map((route) => ({ method: route.method, path: route.path === '/' ? base : `${base}${route.path.replace(/:\w+/g, (param) => PARAMS[param] ?? param)}` })),
);

// todo lo que se puede registrar: comida con línea, estado del día, alimento propio, escaneo (off_seen) y pesos
// manual y de hevy el mismo día
async function logEverything(userId: number, token: string) {
  assert.equal((await send(token, 'POST', '/api/meals', { localDate: DAY, slot: 'lunch', items: [{ ref: FIXTURE_FOODS.chicken, grams: 150, basis: 'grams' }] })).status, 201);
  assert.equal((await send(token, 'PUT', `/api/days/${DAY}/completeness`, { completeness: 'complete' })).status, 200);
  assert.equal((await send(token, 'POST', '/api/foods/mine', { name: 'Tortilla de patatas', brand: null, ean: '8480000160164', servingG: 150, per100: nutrients(190) })).status, 201);
  assert.equal((await get(token, `/api/foods/barcode?ean=${EAN}`)).status, 200);
  assert.equal((await send(token, 'PUT', `/api/weights/${DAY}`, { kg: 79.5 })).status, 204);
  getDb().insert(weightEntry).values({ userId, localDate: DAY, kg: 80.1, fatPct: null, source: 'hevy', hevyDerived: true, updatedAt: new Date() }).run();
}

const withdraw = (token: string) => send(token, 'POST', '/api/consents/withdraw', { kind: 'health_data' });

test('sin consentimiento, cada ruta de comida y peso responde 403 consent; las de cuenta siguen abiertas', async () => {
  const { token } = testUser('no-consent', { consent: false });
  assert.ok(gatedRoutes.some((route) => route.method === 'GET' && route.path === '/api/foods/search'), 'la tabla sale de los routers');
  for (const { method, path } of gatedRoutes) {
    const res = await send(token, method, path, method === 'GET' || method === 'DELETE' ? undefined : {});
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.deepEqual(await res.json(), { error: CONSENT_ERROR }, `${method} ${path}`);
  }
  assert.equal((await get(token, '/api/me')).status, 200);
  assert.equal((await get(token, '/api/hevy')).status, 200);
  assert.equal((await get(token, '/api/hevy/workouts')).status, 403, 'los entrenos de hevy también son datos de salud');
});

test('retirarlo purga en la misma petición solo lo del titular, hevy incluido, con recuentos y sin valores', async () => {
  off.put(EAN, offProduct('Yogur griego natural', 120, 6, 4, 10));
  const owner = testUser('purge-owner');
  const other = testUser('purge-other');
  await logEverything(owner.userId, owner.token);
  await logEverything(other.userId, other.token);
  const before = rowsOf(other.userId);
  assert.deepEqual(rowsOf(owner.userId), { mealItems: 1, meals: 1, dayLogs: 1, userFoods: 1, offSeen: 1, weights: 2 });

  assert.equal((await withdraw(owner.token)).status, 204);
  assert.deepEqual(rowsOf(owner.userId), { mealItems: 0, meals: 0, dayLogs: 0, userFoods: 0, offSeen: 0, weights: 0 });
  assert.deepEqual(rowsOf(other.userId), before, 'lo de otro titular no se toca');
  assert.ok(getOffProduct(EAN), 'la caché compartida de off se queda');

  const audit = getDb().select().from(auditLog).where(and(eq(auditLog.userId, owner.userId), eq(auditLog.action, 'health.purge'))).all();
  assert.deepEqual(
    audit.map((row) => row.counts),
    [{ hevy: 1, mealItems: 1, meals: 1, dayLogs: 1, userFoods: 1, offSeen: 1, weights: 1, bodyProfile: 0 }],
  );
  const ledger = getDb().select({ scope: deletionLedger.scope }).from(deletionLedger).where(eq(deletionLedger.subject, `user:${owner.userId}`)).all();
  assert.deepEqual(ledger.map((row) => row.scope).sort(), ['health', 'hevy']);
  assert.equal((await get(owner.token, `/api/days/${DAY}`)).status, 403);
});

test('el peso de hevy y el manual del mismo día desaparecen los dos', async () => {
  const { userId, token } = testUser('purge-weights');
  assert.equal((await send(token, 'PUT', `/api/weights/${DAY}`, { kg: 70.2 })).status, 204);
  getDb().insert(weightEntry).values({ userId, localDate: DAY, kg: 70.6, fatPct: null, source: 'hevy', hevyDerived: true, updatedAt: new Date() }).run();
  assert.equal(rowsOf(userId).weights, 2);

  assert.equal((await withdraw(token)).status, 204);
  assert.deepEqual(getDb().select().from(weightEntry).where(eq(weightEntry.userId, userId)).all(), []);
});

test('volver a consentir empieza con el registro vacío y funciona', async () => {
  off.put(EAN, offProduct('Yogur griego natural', 120, 6, 4, 10));
  const { userId, token } = testUser('purge-regrant');
  await logEverything(userId, token);
  assert.equal((await withdraw(token)).status, 204);
  assert.equal((await send(token, 'POST', '/api/consents', { kind: 'health_data', version: CONSENT_VERSION, textSha256: 'c'.repeat(64) })).status, 204);

  const empty = (await (await get(token, `/api/days/${DAY}`)).json()) as DayLogResponse;
  assert.deepEqual([empty.status, empty.meals], ['unlogged', []]);
  assert.deepEqual(((await (await get(token, `/api/weights?from=${DAY}&to=${DAY}`)).json()) as WeightsResponse).entries, []);
  assert.deepEqual(((await (await get(token, '/api/foods/mine')).json()) as UserFoodsResponse).foods, []);
  assert.equal((await get(token, `/api/foods/item?ref=off:${EAN}`)).status, 404, 'el escaneo de antes ya no abre la caché');

  const logged = await send(token, 'POST', '/api/meals', { localDate: DAY, slot: 'dinner', items: [{ ref: FIXTURE_FOODS.banana, grams: 120, basis: 'grams' }] });
  assert.equal(logged.status, 201);
  assert.equal(((await logged.json()) as DayLogResponse).meals.length, 1);
});
