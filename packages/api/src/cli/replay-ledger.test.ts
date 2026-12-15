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
import Database from 'better-sqlite3';
import { Decrypter, generateIdentity, identityToRecipient } from 'age-encryption';
import type { JobContext } from '@platform/observability';
import app from '../app.js';
import { closeDb, getDb } from '../db/connection.js';
import { consents, deletionLedger, weightEntry } from '../db/schema.js';
import { readLedgerFile } from '../queries/ledger.js';
import { createUser } from '../queries/users.js';
import { createBackup } from '../services/backup.js';
import { OFF_PRODUCT, SEED_DAY, SEED_EAN, logEverything } from '../testing/account-env.js';
import { consentRequest, testUser } from '../testing/hevy-env.js';
import { nutritionTestEnv } from '../testing/nutrition-env.js';
import { rowsByTable } from '../testing/schema-tables.js';
import { INSTANCE_ID_KEY, SESSION_COOKIE } from '../constants.js';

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
  // sin --apply, la simulación: dice dónde y cuánto por alcance, y no toca nada
  const dry = run('--from', pre);
  assert.equal(dry.status, 0, dry.stderr);
  assert.ok(dry.stdout.includes(`replay-ledger: destino ${live}`));
  assert.match(dry.stdout, /por re-aplicar account 1, hevy 2, health 2, ai 1 \(6\); ya estaban 2/);
  assert.match(dry.stdout, /simulación: no se ha cambiado nada; repítelo con --apply/);
  assert.ok(rowsOf(gone.userId) > 0 && weightsOf(purged.userId) > 0, 'la simulación no borra');
  const replay = run('--from', pre, '--apply');
  assert.equal(replay.status, 0, replay.stderr);
  assert.match(replay.stdout, /replay-ledger: 6 borrados re-aplicados \(0 solo apuntados/);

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

  const again = run('--from', pre, '--apply');
  assert.match(again.stdout, /\(0\); ya estaban 8/);
  assert.match(again.stdout, /replay-ledger: 0 borrados re-aplicados/);
  assert.ok(createUser({ sub: 'replay-after', email: null, name: null }).id > lastUser, 'un id de la base perdida no se vuelve a dar');
  closeDb();
  fixtures = { live, pre, dir, kept: kept.userId };
});

let fixtures: { live: string; pre: string; dir: string; kept: number };
// una copia de `from` en `name` con `edit` aplicado a pelo (sqlite, sin migrar)
async function copyOf(from: string, name: string, edit: (db: Database.Database) => void): Promise<string> {
  const path = join(fixtures.dir, name);
  const source = new Database(from, { readonly: true });
  await source.backup(path);
  source.close();
  const db = new Database(path);
  edit(db);
  db.close();
  return path;
}
const instanceOf = (path: string) => readLedgerFile(path).instanceId;

test('replay-ledger se niega con una fuente de otra instalación y, con un apunte inválido, no aplica ninguno pero reserva los ids', async () => {
  const { live, pre, kept } = fixtures;
  assert.match(instanceOf(live) ?? '', /^[0-9a-f]{32}$/, 'la migración sembró el id de la instalación');
  assert.equal(instanceOf(live), instanceOf(pre), 'y viaja en cada copia');
  const foreign = await copyOf(pre, 'foreign.db', (db) => db.prepare(`update app_meta set value = 'otra' where key = ?`).run(INSTANCE_ID_KEY));
  const refused = run('--from', foreign, '--apply');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /foreign\.db es de otra instalación \(otra, no [0-9a-f]{32}\); no se cambia nada/);

  const LOST_USERS = 900;
  const bad = await copyOf(pre, 'bad.db', (db) => {
    const insert = db.prepare('insert into deletion_ledger (subject, scope, at) values (?, ?, ?)');
    insert.run(`user:${kept}`, 'health', Date.now());
    insert.run('user:0', 'health', Date.now());
    insert.run(`user:${kept}`, 'everything', Date.now());
    insert.run('all', 'account', Date.now());
    db.prepare(`update sqlite_sequence set seq = ? where name = 'users'`).run(LOST_USERS);
  });
  const dry = run('--from', bad);
  assert.equal(dry.status, 1, 'la simulación también avisa');
  assert.equal((dry.stderr.match(/apunte inválido/g) ?? []).length, 3);
  const aborted = run('--from', bad, '--apply');
  assert.equal(aborted.status, 1);
  assert.match(aborted.stderr, /3 apuntes inválidos en las fuentes: no se aplica ninguno/);
  assert.ok(weightsOf(kept) > 0, 'el apunte válido tampoco se aplicó');
  assert.ok(createUser({ sub: 'replay-reserved', email: null, name: null }).id > LOST_USERS, 'pero los ids quedaron reservados');
  closeDb();

  // un destino de antes de app_meta toma la instalación de sus fuentes si todo su ledger está en ellas y sus titulares
  // son los de ellas (al menos uno en común: un ledger vacío no prueba nada)
  const unstamped = await copyOf(pre, 'unstamped.db', (db) => db.prepare('delete from app_meta').run());
  const stray = await copyOf(unstamped, 'stray.db', (db) => db.prepare('insert into deletion_ledger (subject, scope, at) values (?, ?, ?)').run('user:1', 'ai', 1));
  process.env.DATABASE_PATH = stray;
  assert.match(run('--from', pre, '--apply').stderr, /stray\.db no tiene id de instalación y su ledger tiene borrados que las fuentes no/);
  const stranger = await copyOf(unstamped, 'stranger.db', (db) => {
    db.prepare('delete from deletion_ledger').run();
    db.prepare(`update users set oidc_sub = 'otra-' || oidc_sub`).run();
  });
  process.env.DATABASE_PATH = stranger;
  const foreignTarget = run('--from', pre);
  assert.equal(foreignTarget.status, 1);
  assert.match(foreignTarget.stdout, /stranger\.db \(instalación sin id, 0 apuntes, 0 de \d+ titulares en las fuentes\)/);
  assert.match(foreignTarget.stderr, /stranger\.db no tiene id de instalación y sus titulares no son los de las fuentes \(0 en común, [1-9]\d* desconocidos\)/);
  assert.equal(instanceOf(stranger), null, 'no adopta nada');
  process.env.DATABASE_PATH = unstamped;
  const adopted = run('--from', pre, '--apply');
  assert.equal(adopted.status, 0, adopted.stderr);
  assert.match(adopted.stdout, /, ([1-9]\d*) de \1 titulares en las fuentes\)/);
  assert.match(adopted.stdout, /toma la instalación [0-9a-f]{32}/);
  assert.equal(instanceOf(unstamped), instanceOf(pre));
  process.env.DATABASE_PATH = live;
});
