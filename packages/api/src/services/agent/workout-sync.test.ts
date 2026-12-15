// la petición fija de la evaluación de entrenos contra el hevy falso y el host de runners falso: la lanza la sync que
// trae un entreno nuevo (el sondeo o el webhook), solo a quien la pidió y para un entreno empezado después de pedirla y
// reciente; una al día (el segundo entreno del día no sale); nunca bajo on_demand; bajo none, solo el responsable; y
// sin runner, nada (sin gastar cupo); un fallo al pedirla nunca tumba la sync
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '../../db/connection.js';
import { auditLog, workoutEvaluation } from '../../db/schema.js';
import { setAgentOptIn } from '../../queries/weekly.js';
import { hevyTestEnv, testUser } from '../../testing/hevy-env.js';
import { makeWorkout } from '../../testing/fake-hevy.js';
import { confirmedDaemon, grantAiConsent, installFakeAgentHost } from '../../testing/agent-env.js';
import { WORKOUT } from '../../constants.js';
import { linkHevyAccount } from '../hevy/connect.js';
import { hevySyncIdle, syncHevy, syncHevyWorkout } from '../hevy/sync.js';
import { scheduleWorkoutEvaluation } from './workout.js';

const { fake, cleanup } = hevyTestEnv('jevi-workout-sync-');
const agent = installFakeAgentHost();
after(() => {
  delete process.env.HEVY_AI_APPROVAL;
  delete process.env.HEVY_AI_OWNER_SUBS;
  agent.restore();
  cleanup();
});
afterEach(() => {
  process.env.HEVY_AI_APPROVAL = 'standing';
  delete process.env.HEVY_AI_OWNER_SUBS;
});
process.env.HEVY_AI_APPROVAL = 'standing';

const HOUR_MS = 3_600_000;
const evaluations = (userId: number) => getDb().select().from(workoutEvaluation).where(eq(workoutEvaluation.userId, userId)).all();
const quotaSpent = (userId: number) => getDb().select().from(auditLog).where(and(eq(auditLog.userId, userId), eq(auditLog.action, 'ai.workout'))).all().length;

// titular con ia, un runner confirmado y hevy enlazado con un entreno de ayer (el backfill lo trae antes de pedirla)
async function syncedUser(sub: string, { runner = true, optIn = true } = {}) {
  const hevyUser = `h-${sub}`;
  fake.addUser(hevyUser);
  fake.putWorkout(hevyUser, makeWorkout(`${sub}-old`, Date.now() - 20 * HOUR_MS));
  const { userId } = testUser(sub);
  grantAiConsent(userId);
  if (runner) await confirmedDaemon(agent.host, userId);
  assert.equal(await linkHevyAccount(userId, fake.code(hevyUser), false), 'connected');
  await hevySyncIdle();
  if (optIn) setAgentOptIn(userId, 'workout', true);
  return { userId, hevyUser };
}

test('la sync que trae un entreno nuevo la pide una vez; el backfill de antes de pedirla y un segundo entreno del día, no', async () => {
  const { userId, hevyUser } = await syncedUser('wsync-poll');
  assert.equal(evaluations(userId).length, 0, 'el entreno del backfill empezó antes de pedirla');
  await syncHevy(userId);
  assert.equal(evaluations(userId).length, 0, 'una pasada sin entreno nuevo no pide nada');

  fake.putWorkout(hevyUser, makeWorkout('wsync-poll-new', Date.now()));
  await syncHevy(userId);
  const [first] = evaluations(userId);
  assert.deepEqual([first?.workoutId, first?.trigger, first?.status, first?.hevyDerived], ['wsync-poll-new', 'scheduled', 'evaluating', true]);
  assert.equal(agent.host.runs.get(userId, first!.runId!)?.kind, 'workout');
  await syncHevy(userId);
  assert.deepEqual([evaluations(userId).length, quotaSpent(userId)], [1, 1], 'la misma, sin cupo');

  fake.putWorkout(hevyUser, makeWorkout('wsync-poll-second', Date.now() + HOUR_MS));
  await syncHevy(userId);
  assert.deepEqual([evaluations(userId).length, quotaSpent(userId)], [1, 1], `${WORKOUT.dailyQuota} al día`);
});

test('el webhook de un entreno nuevo también la pide; quien no la pidió no la recibe', async () => {
  const { userId, hevyUser } = await syncedUser('wsync-hook');
  fake.putWorkout(hevyUser, makeWorkout('wsync-hook-new', Date.now()));
  await syncHevyWorkout(userId, 'wsync-hook-new');
  assert.deepEqual(evaluations(userId).map((row) => row.workoutId), ['wsync-hook-new']);

  const quiet = await syncedUser('wsync-quiet', { optIn: false });
  fake.putWorkout(quiet.hevyUser, makeWorkout('wsync-quiet-new', Date.now()));
  await syncHevy(quiet.userId);
  assert.equal(evaluations(quiet.userId).length, 0);
});

test('nunca bajo on_demand; bajo none solo el responsable; sin runner, nada ni cupo', async () => {
  process.env.HEVY_AI_APPROVAL = 'on_demand';
  const onDemand = await syncedUser('wsync-on-demand');
  fake.putWorkout(onDemand.hevyUser, makeWorkout('wsync-on-demand-new', Date.now()));
  await syncHevy(onDemand.userId);
  assert.equal(evaluations(onDemand.userId).length, 0, 'on_demand: solo el botón');

  process.env.HEVY_AI_APPROVAL = 'none';
  process.env.HEVY_AI_OWNER_SUBS = 'wsync-owner';
  const stranger = await syncedUser('wsync-stranger');
  fake.putWorkout(stranger.hevyUser, makeWorkout('wsync-stranger-new', Date.now()));
  await syncHevy(stranger.userId);
  assert.deepEqual([evaluations(stranger.userId).length, quotaSpent(stranger.userId)], [0, 0], 'none: no es el responsable');
  const owner = await syncedUser('wsync-owner');
  fake.putWorkout(owner.hevyUser, makeWorkout('wsync-owner-new', Date.now()));
  await syncHevy(owner.userId);
  assert.equal(evaluations(owner.userId).length, 1, 'el responsable sí');

  process.env.HEVY_AI_APPROVAL = 'standing';
  const idle = await syncedUser('wsync-idle', { runner: false });
  fake.putWorkout(idle.hevyUser, makeWorkout('wsync-idle-new', Date.now()));
  await syncHevy(idle.userId);
  assert.deepEqual([evaluations(idle.userId).length, quotaSpent(idle.userId)], [0, 0]);
});

test('un fallo al pedirla (aquí, sin su tabla) no sale de scheduleWorkoutEvaluation: la sync sigue', async () => {
  const { userId, hevyUser } = await syncedUser('wsync-broken');
  fake.putWorkout(hevyUser, makeWorkout('wsync-broken-new', Date.now()));
  const since = new Date();
  await syncHevy(userId);
  getDb().run(sql`ALTER TABLE workout_evaluation RENAME TO workout_evaluation_off`);
  try {
    assert.equal(scheduleWorkoutEvaluation(userId, since, Date.now()), false);
  } finally {
    getDb().run(sql`ALTER TABLE workout_evaluation_off RENAME TO workout_evaluation`);
  }
});
