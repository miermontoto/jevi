// aviso de deriva de la spec contra el hevy falso: una spec distinta de la generada avisa; un error http falla el job
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { hevyTestEnv } from '../../testing/hevy-env.js';
import { checkHevySpecDrift } from './spec-drift.js';

const { fake, cleanup } = hevyTestEnv('jevi-hevy-spec-');
after(cleanup);

test('una spec publicada distinta de la generada se marca como deriva', async () => {
  fake.state.spec = '{"openapi":"3.0.0","paths":{}}';
  assert.equal(await checkHevySpecDrift(), 'drift');
  assert.equal(fake.count('GET /developers.hevy.com/openapi.json'), 1);
});

test('un error http de la spec lanza (el job lo marca como fallido)', async () => {
  fake.failNext(503);
  await assert.rejects(checkHevySpecDrift(), /http 503/);
});
