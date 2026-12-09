// cliente de hevy: el presupuesto global (800 en cualquier ventana de 5 min, pausa de ventana) y el adaptador de
// sobres contra el hevy falso
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { installFakeHevy, makeWorkout } from '../../testing/fake-hevy.js';
import { HEVY_BUDGET } from '../../constants.js';
import { createHevyApi, createRequestBudget, HevyBusyError, HevyHttpError, requestHevyTokens, type Clock } from './client.js';

process.env.HEVY_CLIENT_ID = 'client';
process.env.HEVY_CLIENT_SECRET = 'secret';
const fake = installFakeHevy();
after(() => fake.restore());

const { requests: LIMIT, windowMs: WINDOW } = HEVY_BUDGET;

// reloj manual: sleep no espera, anota cuánto habría esperado
const manualClock = () => {
  const waits: number[] = [];
  const clock: Clock & { t: number } = { t: 0, now: () => clock.t, sleep: async (ms) => void waits.push(ms) };
  return { clock, waits };
};

const apiFor = async (user: string, options = {}) => {
  fake.addUser(user);
  const { access_token } = await requestHevyTokens({ grant_type: 'authorization_code', code: fake.code(user) });
  return createHevyApi({ token: async () => access_token, renew: async () => access_token }, options);
};

test('el presupuesto deja 800 peticiones seguidas y la 801 espera a que la primera cumpla 5 minutos', async () => {
  const { clock, waits } = manualClock();
  const budget = createRequestBudget(HEVY_BUDGET, clock);
  await Promise.all(Array.from({ length: LIMIT }, () => budget.take()));
  assert.deepEqual(waits, []);
  clock.t = 1_000;
  await budget.take();
  assert.deepEqual(waits, [WINDOW - 1_000]);
});

test('ninguna ventana de 5 minutos ve más de 800, aunque lleguen en ráfagas escalonadas', async () => {
  const clock = { t: 0 };
  const reserved: number[] = [];
  const budget = createRequestBudget(HEVY_BUDGET, { now: () => clock.t, sleep: async (ms) => void reserved.push(clock.t + ms) });
  for (const at of [0, 120_000, 240_000]) {
    clock.t = at;
    for (let i = 0; i < 600; i += 1) {
      const before = reserved.length;
      await budget.take();
      if (reserved.length === before) reserved.push(clock.t);
    }
  }
  reserved.forEach((at, k) => {
    if (k >= LIMIT) assert.ok(at - reserved[k - LIMIT]! >= WINDOW, `reserva ${k}`);
  });
  // con recarga continua (800 de capacidad + 800 por ventana) la tercera ráfaga cabría entera en [0, 5 min)
  assert.equal(reserved.filter((at) => at < WINDOW).length, LIMIT);
});

test('una pausa de ventana frena lo nuevo, y una llamada con espera máxima falla en vez de esperar', async () => {
  const { clock, waits } = manualClock();
  const budget = createRequestBudget(HEVY_BUDGET, clock);
  budget.pause(WINDOW);
  await assert.rejects(budget.take(10_000), HevyBusyError);
  await budget.take();
  assert.deepEqual(waits, [WINDOW]);
});

test('el adaptador normaliza los sobres: listados paginados, {data} del perfil, entreno pelado y 404 → null', async () => {
  const api = await apiFor('u-adapter');
  const now = Date.now();
  Array.from({ length: 12 }, (_, i) => fake.putWorkout('u-adapter', makeWorkout(`w${i}`, now - i * 86_400_000)));

  assert.equal((await api.userInfo())?.id, 'u-adapter');
  const first = await api.workouts(1);
  assert.deepEqual([first.pageCount, first.items.length], [2, 10]);
  assert.equal((await api.workouts(2)).items.length, 2);
  assert.deepEqual(await api.workouts(3), { page: 3, pageCount: 0, items: [] });
  assert.equal((await api.workout('w3'))?.id, 'w3');
  assert.equal(await api.workout('missing'), null);
  const events = await api.workoutEvents(new Date(now - 2 * 86_400_000), 1);
  assert.ok(events.items.length > 0 && events.items.every((e) => e.type === 'updated'));
  assert.equal((await api.exerciseTemplates(1)).items.length > 0, true);
});

test('un 429 o un 5xx pausan el presupuesto una ventana entera y lanzan', async () => {
  const waits: number[] = [];
  const budget = createRequestBudget(HEVY_BUDGET, { now: Date.now, sleep: async (ms) => void waits.push(ms) });
  const api = await apiFor('u-429', { budget });
  fake.failNext(429);
  await assert.rejects(api.workouts(1), (err) => err instanceof HevyHttpError && err.status === 429);
  await api.workouts(1);
  assert.equal(waits.length, 1);
  assert.ok(waits[0]! > WINDOW - 1_000);
  fake.failNext(503);
  await assert.rejects(api.workouts(1), (err) => err instanceof HevyHttpError && err.status === 503);
});
