// sin los términos no se trata nada aunque salud e ia sigan dados: ni tools de agentes, ni el webhook de hevy, ni
// conectarlo, ni la revisión del lunes o la de un entreno, ni vincular otra máquina; retirarlos cancela los runs. lo que
// reduce el tratamiento sigue abierto: desconectar hevy, desvincular una máquina y quitar una petición fija
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { DEFAULT_TIMEZONE, HEVY_ERROR_PARAM, TERMS_CONSENT } from '@jevi/contracts';
import app from '../app.js';
import { agentToolsFor, allowAgentTool, runAccess } from '../services/agent/access.js';
import { runnerHost } from '../services/agent/runner.js';
import { lastClosedWeek, requestWeeklyEvaluation } from '../services/agent/weekly.js';
import { requestWorkoutEvaluation } from '../services/agent/workout.js';
import { receiveHevyWorkout } from '../services/hevy/sync.js';
import { OFF_PRODUCT, SEED_EAN, seedAccount } from '../testing/account-env.js';
import { testUser } from '../testing/hevy-env.js';
import { nutritionTestEnv } from '../testing/nutrition-env.js';
import { pairCredential } from '../testing/runner-daemon.js';
import { API_ERRORS, SESSION_COOKIE } from '../constants.js';

const { off, cleanup } = nutritionTestEnv('jevi-terms-processing-');
after(cleanup);

const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });

test('retirar los términos para todo tratamiento aunque salud e ia sigan dados, y deja reducirlo', async () => {
  off.put(SEED_EAN, OFF_PRODUCT);
  const { userId, token } = testUser('terms-withdrawn');
  const { daemon } = await seedAccount(userId, token);
  const run = runnerHost.runs.list(userId, {})[0]!;
  const tool = agentToolsFor(run, runAccess(run))[0]!;
  assert.ok(allowAgentTool({ userId, run }, tool), 'con los términos, el run usa sus tools');

  assert.equal((await send(token, 'POST', '/api/consents/withdraw', { kind: TERMS_CONSENT })).status, 204);
  assert.equal(runnerHost.runs.list(userId, {})[0]!.status, 'canceled', 'retirarlos cancela sus runs');
  assert.equal(allowAgentTool({ userId, run }, tool), false, 'ninguna tool');
  assert.equal(receiveHevyWorkout(`hevy-${userId}`, 'w-new'), 'no_consent', 'el webhook no sincroniza');
  const now = Date.now();
  const runs = runnerHost.runs.list(userId, {}).length;
  assert.ok('error' in requestWeeklyEvaluation(userId, lastClosedWeek(now, DEFAULT_TIMEZONE), 'scheduled', now), 'el lunes no programa');
  assert.ok('error' in requestWorkoutEvaluation(userId, `w-${userId}`, 'scheduled', now)!, 'ni la evaluación de un entreno');
  assert.equal(runnerHost.runs.list(userId, {}).length, runs, 'ningún run nuevo');
  const start = await app.request('/api/hevy/oauth/start', { headers: { ...cookie(token), 'sec-fetch-site': 'same-origin' } });
  assert.equal(new URL(start.headers.get('location') ?? '', 'http://x').searchParams.get(HEVY_ERROR_PARAM), 'consent', 'ni conectar hevy');
  await assert.rejects(pairCredential(userId), 'ni vincular otra máquina');

  // reducir el tratamiento no espera a los términos; ampliarlo, sí
  const standing = await send(token, 'PUT', '/api/weekly/standing', { enabled: true });
  assert.deepEqual([standing.status, ((await standing.json()) as { error: string }).error], [403, API_ERRORS.terms]);
  assert.equal((await send(token, 'PUT', '/api/weekly/standing', { enabled: false })).status, 204);
  assert.equal((await send(token, 'PUT', '/api/workouts/standing', { enabled: false })).status, 204);
  assert.equal((await send(token, 'DELETE', `/api/agent/machines/${daemon.machine.id}`)).status, 200, 'desvincular');
  assert.equal((await send(token, 'POST', '/api/hevy/disconnect')).status, 204, 'desconectar hevy');
  assert.equal((await send(token, 'PUT', '/api/weights/2026-12-14', { kg: 80 })).status, 403, 'lo demás sigue cerrado');
});
