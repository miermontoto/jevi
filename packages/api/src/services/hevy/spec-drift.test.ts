// aviso de deriva de la spec contra el hevy falso: una spec distinta de la generada avisa, y aparte si cambió la forma
// del GET o del PUT de una rutina (o ya no se encuentra), que cierra la escritura de rutinas; un error http falla el job
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { RoutineProposalView } from '@jevi/contracts';
import { routineTestEnv } from '../../testing/routine-env.js';
import { ROUTINE_SPEC_KEYS } from './routine-body.js';
import { checkHevySpecDrift, routineWritesBlocked } from './spec-drift.js';

const { fake, cleanup, decide, progressing } = routineTestEnv('jevi-hevy-spec-');
after(cleanup);

const props = (keys: readonly string[], nested: Record<string, unknown> = {}) => ({ type: 'object', properties: { ...Object.fromEntries(keys.map((key) => [key, { type: 'string' }])), ...nested } });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: unknown) => ({ content: { 'application/json': { schema } } });
// una spec con el GET y el PUT de una rutina como los publica hevy: el GET por $ref a Routine con ejercicios y series
// en línea, el PUT por $ref a su cuerpo, ejercicio y serie
const specWith = (putSet: readonly string[] = ROUTINE_SPEC_KEYS.put.set, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    openapi: '3.0.0',
    paths: {
      ...extra,
      '/v1/routines/{routineId}': {
        get: { responses: { 200: json(props([], { routine: ref('Routine') })) } },
        put: { requestBody: json(ref('PutRoutinesRequestBody')) },
      },
    },
    components: {
      schemas: {
        Routine: props(ROUTINE_SPEC_KEYS.get.routine, {
          exercises: { type: 'array', items: props(ROUTINE_SPEC_KEYS.get.exercise, { sets: { type: 'array', items: props(ROUTINE_SPEC_KEYS.get.set) } }) },
        }),
        PutRoutinesRequestBody: props([], { routine: props(ROUTINE_SPEC_KEYS.put.routine, { exercises: { type: 'array', items: ref('PutRoutinesRequestExercise') } }) }),
        PutRoutinesRequestExercise: props(ROUTINE_SPEC_KEYS.put.exercise, { sets: { type: 'array', items: ref('PutRoutinesRequestSet') } }),
        PutRoutinesRequestSet: props(putSet),
      },
    },
  });

test('una spec publicada distinta de la generada se marca como deriva; si toca la rutina que jevi escribe, aparte', async () => {
  fake.state.spec = specWith(undefined, { '/v1/otra': {} });
  assert.equal(await checkHevySpecDrift(), 'drift', 'otro cambio, la misma forma de rutina');
  assert.equal(fake.count('GET /developers.hevy.com/openapi.json'), 1);
  fake.state.spec = specWith([...ROUTINE_SPEC_KEYS.put.set, 'rpe_target']);
  assert.equal(await checkHevySpecDrift(), 'routine_put', 'el PUT admite un campo nuevo en la serie');
  fake.state.spec = '{"openapi":"3.0.0","paths":{}}';
  assert.equal(await checkHevySpecDrift(), 'routine_put', 'sin el endpoint de la rutina tampoco se da por buena');
});

test('un error http de la spec lanza (el job lo marca como fallido)', async () => {
  fake.failNext(503);
  await assert.rejects(checkHevySpecDrift(), /http 503/);
});

test('una deriva de la forma de la rutina cierra su escritura (hevy_unavailable, sin llamar a hevy) hasta que vuelve a coincidir', async () => {
  const user = await progressing('spec-blocked');
  fake.state.spec = specWith([...ROUTINE_SPEC_KEYS.put.set, 'rpe_target']);
  assert.equal(await checkHevySpecDrift(), 'routine_put');
  assert.ok(routineWritesBlocked());
  const calls = fake.calls.length;
  const blocked = await decide(user.token, user.proposal);
  assert.equal(blocked.status, 503);
  assert.deepEqual(await blocked.json(), { error: 'hevy_unavailable' });
  assert.equal(fake.calls.length, calls, 'ni el GET');

  fake.state.spec = specWith(undefined, { '/v1/otra': {} });
  assert.equal(await checkHevySpecDrift(), 'drift', 'otra deriva, con la forma de rutina de routine-body.ts');
  assert.ok(!routineWritesBlocked());
  const res = await decide(user.token, user.proposal);
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as RoutineProposalView).status, 'applied');
});
