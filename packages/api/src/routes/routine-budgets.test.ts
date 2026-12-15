// los presupuestos de PUT de rutina en su propio proceso (están en memoria, por ventana de 5 min): por titular corta
// antes de llamar a hevy, y el global también, porque su hueco se reserva antes del GET
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { hevyRoutinePutBudget } from '../services/hevy/client.js';
import { routineTestEnv } from '../testing/routine-env.js';
import { HEVY_ROUTINE_PUT_BUDGET } from '../constants.js';

const { fake, cleanup, proposalsOf, decide, progressing } = routineTestEnv('jevi-routine-budgets-');
after(cleanup);

test('por titular: pasado su tope, 429 sin llamar a hevy', async () => {
  const user = await progressing('budget');
  for (let i = 0; i < HEVY_ROUTINE_PUT_BUDGET.perUser.max; i += 1) {
    fake.failNext(503);
    assert.equal((await decide(user.token, user.proposal)).status, 503, `intento ${i + 1}: hevy no responde`);
  }
  const calls = fake.calls.length;
  const limited = await decide(user.token, user.proposal);
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: 'rate_limited' });
  assert.equal(fake.calls.length, calls, 'sin hueco, ni el GET');
});

test('global: sin hueco de PUT, 429 antes del GET y la propuesta sigue', async () => {
  const user = await progressing('budget-global');
  await Promise.allSettled(Array.from({ length: HEVY_ROUTINE_PUT_BUDGET.global.requests }, () => hevyRoutinePutBudget.take(0)));
  const calls = fake.calls.length;
  const res = await decide(user.token, user.proposal);
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { error: 'rate_limited' });
  assert.equal(fake.calls.length, calls, 'el hueco del PUT se reserva antes del GET: hevy no oye nada');
  assert.deepEqual(await proposalsOf(user.token), [user.proposal]);
});
