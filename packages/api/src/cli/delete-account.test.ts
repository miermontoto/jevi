// delete-account como lo corre el operador (proceso aparte sobre la misma db): sin un id sale con uso, un id que no
// existe falla, sin --apply no borra nada y con --apply no queda ninguna fila del titular y el borrado queda en el
// ledger; los demás titulares siguen
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDb, getDb } from '../db/connection.js';
import { deletionLedger } from '../db/schema.js';
import { OFF_PRODUCT, SEED_EAN, logEverything } from '../testing/account-env.js';
import { testUser } from '../testing/hevy-env.js';
import { nutritionTestEnv } from '../testing/nutrition-env.js';
import { rowsByTable } from '../testing/schema-tables.js';
import { DELETION_SUBJECT_USER_PREFIX } from '../constants.js';

const { off, cleanup } = nutritionTestEnv('jevi-delete-account-');
after(cleanup);

const CLI = fileURLToPath(new URL('./delete-account.ts', import.meta.url));
const MISSING_USER = 999_999;
const run = (...args: string[]) => {
  closeDb();
  return spawnSync(process.execPath, [...process.execArgv, CLI, ...args], { env: process.env, encoding: 'utf8' });
};
const rowsOf = (userId: number) => Object.values(rowsByTable(userId)).reduce((sum, n) => sum + n, 0);

test('delete-account: simulación sin --apply, borrado entero con él', async () => {
  off.put(SEED_EAN, OFF_PRODUCT);
  const minor = testUser('delete-minor');
  const other = testUser('delete-other');
  for (const user of [minor, other]) await logEverything(user.userId, user.token);
  const before = [rowsOf(minor.userId), rowsOf(other.userId)];

  for (const args of [[], ['abc'], ['1', '2']]) {
    const usage = run(...args);
    assert.equal(usage.status, 2);
    assert.match(usage.stderr, /uso: delete-account <userId> \[--apply\]/);
  }
  const missing = run(String(MISSING_USER), '--apply');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no hay titular/);

  const dry = run(String(minor.userId));
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /simulación/);
  assert.deepEqual([rowsOf(minor.userId), rowsOf(other.userId)], before);

  const applied = run(String(minor.userId), '--apply');
  assert.equal(applied.status, 0, applied.stderr);
  assert.equal(rowsOf(minor.userId), 0);
  assert.equal(rowsOf(other.userId), before[1]);
  const ledger = getDb().select().from(deletionLedger).where(eq(deletionLedger.subject, `${DELETION_SUBJECT_USER_PREFIX}${minor.userId}`)).all();
  assert.ok(ledger.some((entry) => entry.scope === 'account'));
});
