// seed-demo como lo corre el operador (proceso aparte sobre la misma db): uso con semanas de menos, sin --apply no
// escribe nada, con --apply siembra la cuenta del escaparate (nada de hevy ni de ia, consentimientos marcados) con la
// banda de tdee, el entreno y las comidas llenos, y repetido la borra entera y la crea de nuevo
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { addDays, CONSENT_KINDS, localDate, weekStartOf } from '@jevi/contracts';
import { closeDb, getDb } from '../db/connection.js';
import { consents, deletionLedger, hevyConnection, hevyWorkout, meal, users, weightEntry } from '../db/schema.js';
import { weekBundle } from '../services/metrics.js';
import { hevyDerivedCounts, hevyTestEnv, totalOf } from '../testing/hevy-env.js';
import { rowsByTable } from '../testing/schema-tables.js';
import { DELETION_SUBJECT_USER_PREFIX, DEMO_GOAL, DEMO_SEED, DEMO_SUB } from '../constants.js';

const { cleanup } = hevyTestEnv('jevi-seed-demo-');
after(cleanup);

const CLI = fileURLToPath(new URL('./seed-demo.ts', import.meta.url));
const DAYS_PER_WEEK = 7;
const run = (...args: string[]) => {
  closeDb();
  return spawnSync(process.execPath, [...process.execArgv, CLI, ...args], { env: process.env, encoding: 'utf8' });
};
const demoUser = () => getDb().select().from(users).where(eq(users.oidcSub, DEMO_SUB)).get();
const countOf = (rows: unknown[]) => rows.length;

test('seed-demo: simulación sin --apply, la cuenta sembrada con él y reseteada al repetir', () => {
  const usage = run('--weeks', String(DEMO_SEED.minWeeks - 1));
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /uso: seed-demo/);

  const dry = run();
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /simulación/);
  assert.equal(demoUser(), undefined);

  const applied = run('--apply', '--locale', 'es');
  assert.equal(applied.status, 0, applied.stderr);
  const user = demoUser()!;
  assert.deepEqual([user.showcase, user.email, user.timezone], [true, null, DEMO_SEED.timezone]);
  const granted = getDb().select().from(consents).where(eq(consents.userId, user.id)).all();
  assert.deepEqual(granted.map((row) => row.kind).sort(), [...CONSENT_KINDS].sort());
  assert.ok(granted.every((row) => row.textSha256 === DEMO_SEED.consentMark && row.locale === null));
  assert.equal(totalOf(hevyDerivedCounts(user.id)), 0, 'nada pasa por hevy');
  assert.equal(getDb().select().from(hevyConnection).where(eq(hevyConnection.userId, user.id)).get(), undefined);
  assert.ok(countOf(getDb().select().from(hevyWorkout).where(eq(hevyWorkout.userId, user.id)).all()) >= DEMO_SEED.minWeeks);
  assert.ok(countOf(getDb().select().from(weightEntry).where(eq(weightEntry.userId, user.id)).all()) >= DEMO_SEED.minWeeks * DAYS_PER_WEEK - DAYS_PER_WEEK);
  assert.ok(countOf(getDb().select().from(meal).where(eq(meal.userId, user.id)).all()) > 0);

  const today = localDate(Date.now(), DEMO_SEED.timezone);
  const closedWeek = addDays(weekStartOf(today), -DAYS_PER_WEEK);
  const { fields } = weekBundle(user.id, DEMO_SEED.timezone, closedWeek, DEMO_GOAL, today);
  assert.equal(fields.tdee?.value.status, 'ok');
  assert.ok(fields.tdee?.value.low && fields.tdee.value.high, 'con banda');
  assert.ok((fields.training?.value.workouts ?? 0) > 0);
  assert.ok(fields.intake?.value, 'con lo comido');
  assert.ok(fields.targets?.value);

  const again = run('--apply');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, new RegExp(`la cuenta ${user.id} se borra`));
  assert.equal(totalOf(rowsByTable(user.id)), 0);
  assert.notEqual(demoUser()?.id, user.id);
  const ledger = getDb().select().from(deletionLedger).where(eq(deletionLedger.subject, `${DELETION_SUBJECT_USER_PREFIX}${user.id}`)).all();
  assert.ok(ledger.some((entry) => entry.scope === 'account'));
});
