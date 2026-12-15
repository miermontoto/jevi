// cliente de hevy: el presupuesto global (800 en cualquier ventana de 5 min, pausa de ventana) y el adaptador de
// sobres contra el hevy falso
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { trace } from '@opentelemetry/api';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { makeRoutine, makeWorkout } from '../../testing/fake-hevy.js';
import { hevyTestEnv } from '../../testing/hevy-env.js';
import { HEVY_BUDGET } from '../../constants.js';
import { BudgetBusyError, createRequestBudget, type Clock } from '../../request-budget.js';
import { createHevyApi, HevyConfigError, HevyHttpError, HevyInvalidGrantError, requestHevyTokens, reserveRoutineWrite } from './client.js';
import { routinePutShape, writableRoutineSchema } from './routine-body.js';

const { fake, cleanup } = hevyTestEnv('jevi-hevy-client-');
after(cleanup);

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
  await assert.rejects(budget.take(10_000), BudgetBusyError);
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

test('solo un 429 de la api en una llamada de fondo pausa el presupuesto; un 5xx, una interactiva o el endpoint de tokens no', async () => {
  const waits: number[] = [];
  const budget = createRequestBudget(HEVY_BUDGET, { now: Date.now, sleep: async (ms) => void waits.push(ms) });
  const api = await apiFor('u-429', { budget });
  const interactive = await apiFor('u-429-live', { budget, maxWaitMs: 1_000 });
  const throwsStatus = (status: number) => (err: unknown) => err instanceof HevyHttpError && err.status === status;

  for (const [status, call] of [
    [503, () => api.workouts(1)],
    [429, () => interactive.workouts(1)],
    [429, () => requestHevyTokens({ grant_type: 'refresh_token', refresh_token: 'x' }, { budget })],
    [502, () => requestHevyTokens({ grant_type: 'refresh_token', refresh_token: 'x' }, { budget })],
  ] as const) {
    fake.failNext(status);
    await assert.rejects(call(), throwsStatus(status));
  }
  await api.workouts(1);
  assert.deepEqual(waits, []);

  fake.failNext(429);
  await assert.rejects(api.workouts(1), throwsStatus(429));
  await api.workouts(1);
  assert.equal(waits.length, 1);
  assert.ok(waits[0]! > WINDOW - 1_000);
});

test('un error del endpoint de tokens que no es invalid_grant es de configuración', async () => {
  fake.state.clientSecret = 'rotado en hevy';
  await assert.rejects(requestHevyTokens({ grant_type: 'refresh_token', refresh_token: 'x' }), HevyConfigError);
  fake.state.clientSecret = null;
  await assert.rejects(requestHevyTokens({ grant_type: 'refresh_token', refresh_token: 'x' }), HevyInvalidGrantError);
});

test('el GET y el PUT de una rutina salen fuera de la traza en curso (sin span ni traceparent); el resto, dentro', async () => {
  // un proveedor con contexto asíncrono, como en producción (sin exportador)
  new NodeTracerProvider().register();
  const api = await apiFor('u-untraced', await reserveRoutineWrite(0));
  fake.setRoutines('u-untraced', [makeRoutine('rt-untraced', [{ template: 'BENCH', weightKg: 100, repMin: 3, repMax: 5 }])]);
  fake.state.traced.length = 0;
  await trace.getTracer('test').startActiveSpan('request', async (span) => {
    const routine = writableRoutineSchema.parse(await api.routine('rt-untraced'));
    assert.ok(await api.updateRoutine('rt-untraced', routinePutShape(routine)));
    await api.workouts(1);
    span.end();
  });
  assert.deepEqual(fake.state.traced, ['GET api.hevyapp.com/v1/workouts']);
});
