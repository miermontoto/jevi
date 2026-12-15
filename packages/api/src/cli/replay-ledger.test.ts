// replay-ledger como lo corre el operador tras restaurar (proceso aparte sobre la base restaurada): backup cifrado de
// verdad, borrados después de él, restaurar la copia vieja (que los resucita), replay contra la base de antes. el
// titular borrado ya no está en ninguna tabla, la purga de salud vuelve a valer y la retirada queda cerrada, lo que no
// se borró sigue, un borrado anterior a la copia no se repite (lo registrado después de él se queda), repetir el replay
// no hace nada y los ids de la base perdida no se vuelven a dar
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { and, eq, isNull } from 'drizzle-orm';
import { Decrypter, generateIdentity, identityToRecipient } from 'age-encryption';
import type { JobContext } from '@platform/observability';
import app from '../app.js';
import { closeDb, getDb } from '../db/connection.js';
import { consents, deletionLedger, weightEntry } from '../db/schema.js';
import { createUser } from '../queries/users.js';
import { createBackup } from '../services/backup.js';
import { OFF_PRODUCT, SEED_DAY, SEED_EAN, logEverything } from '../testing/account-env.js';
import { consentRequest, testUser } from '../testing/hevy-env.js';
import { nutritionTestEnv } from '../testing/nutrition-env.js';
import { rowsByTable } from '../testing/schema-tables.js';
import { SESSION_COOKIE } from '../constants.js';

const { off, cleanup } = nutritionTestEnv('jevi-replay-ledger-');
after(cleanup);

const CLI = fileURLToPath(new URL('./replay-ledger.ts', import.meta.url));
const job = { span: { setAttribute: () => undefined } } as unknown as JobContext;
const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const send = (token: string, path: string, body: unknown) => app.request(path, { method: 'POST', headers: { cookie: `${SESSION_COOKIE}=${token}`, ...WRITE }, body: JSON.stringify(body) });
const run = (...args: string[]) => {
  closeDb();
  return spawnSync(process.execPath, [...process.execArgv, CLI, ...args], { env: process.env, encoding: 'utf8' });
};
const rowsOf = (userId: number) => Object.values(rowsByTable(userId)).reduce((sum, n) => sum + n, 0);
const weightsOf = (userId: number) => getDb().select().from(weightEntry).where(eq(weightEntry.userId, userId)).all().length;
const activeHealth = (userId: number) => getDb().select().from(consents).where(and(eq(consents.userId, userId), eq(consents.kind, 'health_data'), isNull(consents.withdrawnAt))).all().length;

test('replay-ledger: tras restaurar una copia vieja, lo borrado después vuelve a estar borrado y lo demás sigue', async () => {
  off.put(SEED_EAN, OFF_PRODUCT);
  const gone = testUser('replay-gone');
  const purged = testUser('replay-purged');
  const kept = testUser('replay-kept');
  const regranted = testUser('replay-regranted');
  for (const user of [gone, purged, kept]) await logEverything(user.userId, user.token);
  // un borrado anterior a la copia y lo que el titular registró después de él: el replay no lo toca
  assert.equal((await send(regranted.token, '/api/consents/withdraw', { kind: 'health_data' })).status, 204);
  assert.equal((await send(regranted.token, '/api/consents', consentRequest('health_data'))).status, 204);
  assert.equal((await app.request(`/api/weights/${SEED_DAY}`, { method: 'PUT', headers: { cookie: `${SESSION_COOKIE}=${regranted.token}`, ...WRITE }, body: JSON.stringify({ kg: 70 }) })).status, 204);

  // el backup diario, cifrado como en producción
  const identity = await generateIdentity();
  const dir = dirname(process.env.DATABASE_PATH!);
  const backups = join(dir, 'backups');
  mkdirSync(backups);
  const name = await createBackup({ dir: backups, recipient: await identityToRecipient(identity) }, job);
  assert.deepEqual(readdirSync(backups), [name]);

  // después del backup: una cuenta borrada y una retirada de salud
  assert.equal((await send(gone.token, '/api/account/delete', { phrase: 'delete my account' })).status, 204);
  assert.equal((await send(purged.token, '/api/consents/withdraw', { kind: 'health_data' })).status, 204);
  assert.equal(rowsOf(gone.userId), 0);
  const lastUser = createUser({ sub: 'replay-late', email: null, name: null }).id;

  // restaurar: la base de antes a un lado, la copia descifrada en su sitio
  closeDb();
  const live = process.env.DATABASE_PATH!;
  const pre = join(dir, 'jevi.pre-restore.db');
  renameSync(live, pre);
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  writeFileSync(live, await decrypter.decrypt(readFileSync(join(backups, name))));
  assert.ok(rowsOf(gone.userId) > 0, 'la copia resucita la cuenta borrada');
  assert.ok(weightsOf(purged.userId) > 0 && activeHealth(purged.userId) === 1, 'y lo purgado');

  const usage = run();
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /uso: replay-ledger --from <db>/);
  const replay = run('--from', pre);
  assert.equal(replay.status, 0, replay.stderr);
  assert.match(replay.stdout, /replay-ledger: 6 borrados re-aplicados, 2 ya estaban/);

  assert.equal(rowsOf(gone.userId), 0, 'la cuenta borrada ya no está en ninguna tabla');
  assert.deepEqual([weightsOf(purged.userId), activeHealth(purged.userId)], [0, 0], 'la purga vuelve a valer y la retirada queda cerrada');
  assert.ok(rowsOf(purged.userId) > 0, 'su cuenta sigue');
  assert.ok(weightsOf(kept.userId) > 0, 'lo de quien no borró nada sigue');
  assert.equal(weightsOf(regranted.userId), 1, 'un borrado anterior a la copia no se repite');
  const ledger = (path: string) => {
    closeDb();
    process.env.DATABASE_PATH = path;
    return getDb().select({ subject: deletionLedger.subject, scope: deletionLedger.scope, at: deletionLedger.at }).from(deletionLedger).all().map((row) => `${row.subject}/${row.scope}/${row.at.getTime()}`).sort();
  };
  const preLedger = ledger(pre);
  assert.deepEqual(ledger(live), preLedger, 'el ledger restaurado es el de antes, apunte por apunte');

  const again = run('--from', pre);
  assert.match(again.stdout, /replay-ledger: 0 borrados re-aplicados, 8 ya estaban/);
  assert.ok(createUser({ sub: 'replay-after', email: null, name: null }).id > lastUser, 'un id de la base perdida no se vuelve a dar');
});
