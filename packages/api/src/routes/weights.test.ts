// peso contra la api entera: el manual gana al de hevy el mismo día, quitarlo devuelve el de hevy, desconectar hevy
// borra solo lo derivado (el manual sobrevive), validación de límites y fechas, y aislamiento entre titulares
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { addDays, localDate, type WeightsResponse } from '@jevi/contracts';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import { weightEntry } from '../db/schema.js';
import { testUser } from '../testing/hevy-env.js';
import { nutritionTestEnv } from '../testing/nutrition-env.js';
import { SESSION_COOKIE } from '../constants.js';

const { cleanup } = nutritionTestEnv('jevi-weights-routes-');
after(cleanup);

const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });
const weights = async (token: string, query = '?from=2026-12-01&to=2026-12-31') =>
  ((await (await app.request(`/api/weights${query}`, { headers: cookie(token) })).json()) as WeightsResponse).entries;

const hevyWeight = (userId: number, date: string, kg: number) =>
  getDb().insert(weightEntry).values({ userId, localDate: date, kg, fatPct: null, source: 'hevy', hevyDerived: true, updatedAt: new Date() }).run();

test('el manual gana al de hevy del mismo día y, si se quita, vuelve a contar el de hevy', async () => {
  const { userId, token } = testUser('weights-sub');
  hevyWeight(userId, '2026-12-10', 80.4);
  hevyWeight(userId, '2026-12-11', 80.2);
  assert.equal((await send(token, 'PUT', '/api/weights/2026-12-11', { kg: 79.9, fatPct: 18.5 })).status, 204);
  assert.equal((await send(token, 'PUT', '/api/weights/2026-12-12', { kg: 79.7 })).status, 204);
  assert.deepEqual(await weights(token), [
    { date: '2026-12-10', kg: 80.4, fatPct: null, source: 'hevy' },
    { date: '2026-12-11', kg: 79.9, fatPct: 18.5, source: 'manual' },
    { date: '2026-12-12', kg: 79.7, fatPct: null, source: 'manual' },
  ]);

  assert.equal((await send(token, 'PUT', '/api/weights/2026-12-12', { kg: 79.5 })).status, 204, 'otro manual el mismo día lo sustituye');
  assert.equal((await weights(token)).at(-1)?.kg, 79.5);

  assert.equal((await send(token, 'DELETE', '/api/weights/2026-12-11')).status, 204);
  assert.deepEqual((await weights(token))[1], { date: '2026-12-11', kg: 80.2, fatPct: null, source: 'hevy' });
  assert.equal((await send(token, 'DELETE', '/api/weights/2026-12-10')).status, 404, 'el de hevy no se borra a mano');
});

test('desconectar hevy borra sus pesos y deja los manuales', async () => {
  const { userId, token } = testUser('weights-disconnect');
  hevyWeight(userId, '2026-12-04', 81);
  hevyWeight(userId, '2026-12-05', 80.8);
  await send(token, 'PUT', '/api/weights/2026-12-05', { kg: 80.5 });
  await send(token, 'PUT', '/api/weights/2026-12-06', { kg: 80.3 });

  assert.equal((await send(token, 'POST', '/api/hevy/disconnect')).status, 204);
  assert.deepEqual(await weights(token), [
    { date: '2026-12-05', kg: 80.5, fatPct: null, source: 'manual' },
    { date: '2026-12-06', kg: 80.3, fatPct: null, source: 'manual' },
  ]);
});

test('valida peso, grasa, fechas y rango, y cada titular ve solo lo suyo', async () => {
  const { token } = testUser('weights-validate');
  const other = testUser('weights-other');
  const today = localDate(Date.now(), 'UTC');
  await send(token, 'PUT', `/api/weights/${today}`, { kg: 75 });

  assert.equal((await send(token, 'PUT', `/api/weights/${today}`, { kg: 19 })).status, 400);
  assert.equal((await send(token, 'PUT', `/api/weights/${today}`, { kg: 75, fatPct: 80 })).status, 400);
  assert.equal((await send(token, 'PUT', `/api/weights/${today}`, { kg: '75' })).status, 400);
  assert.equal((await send(token, 'PUT', `/api/weights/${addDays(today, 3)}`, { kg: 75 })).status, 400, 'no se pesa en el futuro');
  assert.equal((await send(token, 'PUT', '/api/weights/2026-13-01', { kg: 75 })).status, 400);
  assert.equal((await app.request('/api/weights?from=2026-12-31&to=2026-12-01', { headers: cookie(token) })).status, 400);
  assert.equal((await app.request('/api/weights?from=2000-01-01&to=2026-12-01', { headers: cookie(token) })).status, 400);

  assert.deepEqual(
    (await weights(token, '')).map((entry) => entry.kg),
    [75],
    'sin rango: los últimos días hasta hoy',
  );
  assert.deepEqual(await weights(other.token, ''), []);
  assert.equal((await send(other.token, 'DELETE', `/api/weights/${today}`)).status, 404);
});
