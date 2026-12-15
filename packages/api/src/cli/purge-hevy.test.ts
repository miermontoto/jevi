// purge-hevy como lo corre el operador (proceso aparte sobre la misma db): sin --all no toca nada; con --all no
// queda ninguna fila hevy_derived de ningún titular, ni conexiones, y el borrado queda en el ledger
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { eq, isNotNull } from 'drizzle-orm';
import { closeDb, getDb } from '../db/connection.js';
import { deletionLedger, hevyConnection, routineProposal, users } from '../db/schema.js';
import { applyRoutineProposal } from '../services/routines.js';
import { linkHevyAccount } from '../services/hevy/connect.js';
import { hevySyncIdle } from '../services/hevy/sync.js';
import { makeRoutine, makeWorkout } from '../testing/fake-hevy.js';
import { hevyDerivedCounts, hevyTestEnv, testUser, totalOf } from '../testing/hevy-env.js';
import { HEVY_ROUTINE_WRITE } from '../constants.js';

const { fake, cleanup } = hevyTestEnv('jevi-purge-cli-');
after(cleanup);

const CLI = fileURLToPath(new URL('./purge-hevy.ts', import.meta.url));
const run = (...args: string[]) => {
  closeDb();
  return spawnSync(process.execPath, [...process.execArgv, CLI, ...args], { env: process.env, encoding: 'utf8' });
};

test('purge-hevy: sin --all sale con uso; con --all borra todo lo de hevy de todos', async () => {
  for (const [sub, hevyUser] of [['cli-a', 'h-cli-a'], ['cli-b', 'h-cli-b']] as const) {
    fake.addUser(hevyUser);
    fake.setRoutines(hevyUser, [makeRoutine(`${hevyUser}-r`, [{ template: 'BENCH', weightKg: 100, repMin: 3, repMax: 5 }], { notes: 'nota' })]);
    fake.putWorkout(hevyUser, makeWorkout(`${hevyUser}-w0`, Date.now() - 3 * 86_400_000));
    fake.putWorkout(hevyUser, makeWorkout(`${hevyUser}-w`, Date.now() - 86_400_000));
    fake.setMeasurements(hevyUser, [{ date: new Date().toISOString().slice(0, 10), weight_kg: 80 }]);
    await linkHevyAccount(testUser(sub).userId, fake.code(hevyUser), false);
  }
  await hevySyncIdle();
  const before = totalOf(hevyDerivedCounts());
  assert.ok(before > 2);
  assert.equal(hevyDerivedCounts().routine_proposal, 2, 'una propuesta de rutina por titular');
  // una aplicada: con la rutina de antes del PUT
  const proposal = getDb().select().from(routineProposal).get()!;
  process.env.HEVY_ROUTINE_WRITE = HEVY_ROUTINE_WRITE.on;
  const applied = await applyRoutineProposal(proposal.userId, { id: proposal.id, updatedAt: proposal.updatedAt.getTime() });
  delete process.env.HEVY_ROUTINE_WRITE;
  assert.ok('proposal' in applied && applied.proposal.status === 'applied');
  const withBefore = () => getDb().select().from(routineProposal).where(isNotNull(routineProposal.hevyBeforeJson)).all().length;
  assert.equal(withBefore(), 1);

  const usage = run();
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /uso: purge-hevy --all/);
  assert.equal(totalOf(hevyDerivedCounts()), before);

  const purge = run('--all');
  assert.equal(purge.status, 0, purge.stderr);
  assert.match(purge.stdout, new RegExp(`purge-hevy: ${before} filas`));
  assert.deepEqual(Object.entries(hevyDerivedCounts()).filter(([, n]) => n > 0), []);
  assert.equal(withBefore(), 0, 'ni la rutina de antes del PUT');
  assert.equal(getDb().select().from(hevyConnection).all().length, 0);
  assert.ok(getDb().select().from(deletionLedger).where(eq(deletionLedger.subject, 'all')).get());
  assert.equal(getDb().select().from(users).all().length, 2, 'las cuentas de jevi siguen');
});
