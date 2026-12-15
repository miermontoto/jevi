// la cuenta entera (j7a). exportación: export/1 con cada tabla del titular (toda tabla suya está en EXPORT_TABLES o
// excluida con su porqué, y ninguna columna con pinta de secreto sale sin decidirlo), solo sus filas, por páginas, sin
// credenciales, nunca con una sesión de solo lectura y con tope por titular. borrado: con la frase escrita; después no
// queda fila suya en ninguna tabla (la misma enumeración), sus máquinas y credenciales están revocadas, el blob que
// otro cita se queda y el ledger guarda el borrado sin datos personales
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { eq, getTableColumns, getTableName } from 'drizzle-orm';
import { createBlobStore, type BlobStore } from '@platform/media';
import { ACCOUNT_ERRORS, ACCOUNT_EXPORT_FORMAT } from '@jevi/contracts';
import app from '../app.js';
import { config } from '../config.js';
import { getDb, getSqlite } from '../db/connection.js';
import { authSession, deletionLedger, hevyWorkout, oauthClient, weightEntry } from '../db/schema.js';
import { EXPORT_KEYS, EXPORT_OMIT, EXPORT_TABLES, exportPageQuery, type ExportTable } from '../queries/export.js';
import { mealPhotos, prepareMealPhoto } from '../services/agent/photos.js';
import { OFF_PRODUCT, SEALED_TOKENS, SEED_EAN, seedAccount } from '../testing/account-env.js';
import { PHOTO } from '../testing/agent-env.js';
import { pairDaemon } from '../testing/runner-daemon.js';
import { testUser } from '../testing/hevy-env.js';
import { nutritionTestEnv } from '../testing/nutrition-env.js';
import { ownerColumn, rowsByTable, userTables } from '../testing/schema-tables.js';
import { ACCOUNT_EXPORT_LIMIT, EXPORT_PAGE_ROWS, SESSION_COOKIE } from '../constants.js';

const { off, cleanup } = nutritionTestEnv('jevi-account-');
after(cleanup);

// las tablas del titular que no salen en la exportación, cada una con su porqué
const EXPORT_EXCLUDED: Readonly<Record<string, string>> = {
  oauthCode: 'codes de vincular un runner: viven un minuto y solo se guarda su hash',
  oauthAccessToken: 'credenciales del daemon y tokens per-run: solo hashes; la máquina sale en rh_runner',
  oauthRefreshToken: 'credenciales del daemon: solo hashes; la máquina sale en rh_runner',
  runnerClient: 'el enlace interno con el cliente dcr de cada máquina que vinculó, para borrarlo con la cuenta; las vigentes salen en rh_runner',
};
// columnas con nombre de secreto que sí salen, cada una con su porqué (las que no, en EXPORT_OMIT)
const SECRET_COLUMN_RE = /token|secret|_enc$|_hash$|password/;
const NOT_SECRET: Readonly<Record<string, string>> = {
  'hevy_workout.input_hash': 'huella del entreno para detectar cambios, no una credencial',
  'weekly_evaluation.bundle_hash': 'huella del bundle que recibió el agente',
  'workout_evaluation.bundle_hash': 'huella del bundle del entreno que recibió el agente',
};
const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const DELETE_PHRASE = { en: 'delete my account', es: 'eliminar mi cuenta' } as const;
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' };
const exportOf = (token: string, site: Record<string, string> = SAME_ORIGIN) => app.request('/api/account/export', { headers: { ...cookie(token), ...site } });
const deleteAccount = (token: string, phrase: string) => app.request('/api/account/delete', { method: 'POST', headers: { ...cookie(token), ...WRITE }, body: JSON.stringify({ phrase }) });
const blobs = () => createBlobStore({ root: config.mediaDir });

interface ExportDoc {
  format: string;
  userId: number;
  tables: Record<string, Record<string, unknown>[]>;
}

async function seeded(sub: string) {
  off.put(SEED_EAN, OFF_PRODUCT);
  const user = testUser(sub);
  return { ...user, ...(await seedAccount(user.userId, user.token)) };
}

// el plan de sqlite de cada página, la primera y una del medio: la tabla se busca por un índice que empieza por su
// titular (o por su run, o su clave es el titular), nunca un SCAN ni un orden aparte (USE TEMP B-TREE), y ninguna
// clave es nula (los row values saltarían esas filas)
const OWNED_SEARCH_RE = /\((user_id|run_id|rowid)=\?/;
const SORT_RE = /TEMP B-TREE/;
test('cada página de la exportación es un rango de un índice: no recorre la tabla entera ni ordena aparte', () => {
  for (const name of Object.keys(EXPORT_TABLES) as ExportTable[]) {
    (EXPORT_KEYS[name] ?? []).forEach((column) => assert.ok(column.notNull, `${name}.${column.name}: una clave nula saltaría filas`));
    const middle = Array.from({ length: (EXPORT_KEYS[name]?.length ?? 0) + 1 }, () => 0);
    for (const cursor of [null, middle]) {
      const { sql, params } = exportPageQuery(1, name, cursor, EXPORT_PAGE_ROWS).toSQL();
      const plan = (getSqlite().prepare(`explain query plan ${sql}`).all(...params) as { detail: string }[]).map((row) => row.detail);
      const search = plan.find((detail) => detail.startsWith(`SEARCH ${getTableName(EXPORT_TABLES[name])} `)) ?? '';
      assert.ok(OWNED_SEARCH_RE.test(search) && !plan.some((detail) => SORT_RE.test(detail)), `${name}: ${plan.join(' | ')}`);
    }
  }
});

test('toda tabla del titular sale en la exportación o está excluida con su porqué; el resto de tablas no es de nadie', () => {
  const owned = [...userTables().keys()];
  assert.ok(owned.includes('rhEvent') && owned.includes('oauthCode') && owned.includes('users'), 'la enumeración ve los objetos de tablas');
  assert.ok(owned.every((name) => ownerColumn(name, userTables().get(name)!)), 'toda tabla del titular lleva user_id: una que cuelgue solo de su padre pide ampliar la exportación y el borrado');
  assert.deepEqual(owned.filter((name) => !(name in EXPORT_TABLES) && !(name in EXPORT_EXCLUDED)), [], 'ni exportada ni excluida: decide dónde va');
  assert.deepEqual(Object.keys(EXPORT_TABLES).filter((name) => !owned.includes(name)), [], 'la exportación solo lleva tablas del titular');
  assert.deepEqual(Object.keys(EXPORT_EXCLUDED).filter((name) => !owned.includes(name) || name in EXPORT_TABLES), [], 'la exclusión solo encoge');
});

test('ninguna columna con nombre de secreto sale sin decidirlo', () => {
  const exported = (Object.entries(EXPORT_TABLES) as [ExportTable, (typeof EXPORT_TABLES)[ExportTable]][]).flatMap(([name, table]) =>
    Object.entries(getTableColumns(table))
      .filter(([key]) => !EXPORT_OMIT[name]?.includes(key))
      .map(([, column]) => `${getTableName(table)}.${column.name}`),
  );
  assert.deepEqual(exported.filter((column) => SECRET_COLUMN_RE.test(column) && !(column in NOT_SECRET)), [], 'quítala con EXPORT_OMIT o justifícala en NOT_SECRET');
  assert.deepEqual(Object.keys(NOT_SECRET).filter((column) => !exported.includes(column)), [], 'la lista solo encoge');
});

test('la exportación es export/1 con todas sus tablas, solo sus filas, por páginas y sin credenciales', async () => {
  const owner = await seeded('export-owner');
  const other = await seeded('export-other');
  // más de una página de pesos
  getDb()
    .insert(weightEntry)
    .values(Array.from({ length: EXPORT_PAGE_ROWS + 5 }, (_, i) => ({ userId: owner.userId, localDate: `2025-01-01#${i}`, kg: 80, source: 'manual' as const, updatedAt: new Date() })))
    .run();
  const counts = rowsByTable(owner.userId);
  assert.deepEqual(Object.keys(counts).filter((name) => counts[name] === 0), [], 'la siembra toca cada tabla del titular');

  const res = await exportOf(owner.token);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition') ?? '', /^attachment; filename="jevi-export-\d{4}-\d{2}-\d{2}\.json"$/);
  const body = await res.text();
  const doc = JSON.parse(body) as ExportDoc;
  assert.equal(doc.format, ACCOUNT_EXPORT_FORMAT);
  assert.equal(doc.userId, owner.userId);
  assert.deepEqual(Object.keys(doc.tables), Object.values(EXPORT_TABLES).map((table) => getTableName(table)));
  (Object.entries(EXPORT_TABLES) as [ExportTable, (typeof EXPORT_TABLES)[ExportTable]][]).forEach(([name, table]) =>
    assert.equal(doc.tables[getTableName(table)]!.length, counts[name], `${name}: todas sus filas`),
  );
  assert.ok(Object.entries(doc.tables).every(([name, rows]) => rows.every((row) => (name === 'users' ? row.id : row.user_id) === owner.userId)), 'solo filas suyas');
  for (const secret of [owner.token, SEALED_TOKENS.access, SEALED_TOKENS.refresh, owner.daemon.bearer]) assert.ok(!body.includes(secret), 'sin credenciales');
  assert.ok(doc.tables.auth_session!.every((row) => !('token' in row)));
  assert.equal(doc.tables.meal_photo![0]!.sha256, prepareMealPhoto(PHOTO.bytes).sha256, 'la foto, por su hash');
  assert.deepEqual(doc.tables.hevy_workout![0]!.payload_json, { exercises: [] }, 'el json guardado sale como json');
  assert.ok(!body.includes(String(other.daemon.bearer)));
  for (const user of [owner, other]) assert.equal((await deleteAccount(user.token, DELETE_PHRASE.en)).status, 204);
});

test('solo la propia app exporta (una navegación de otro sitio no deja nada en descargas), nunca una sesión de solo lectura, y hay un tope por titular', async () => {
  const showcase = testUser('export-readonly');
  getDb().update(authSession).set({ readonly: true }).where(eq(authSession.token, showcase.token)).run();
  assert.equal((await exportOf(showcase.token)).status, 403);
  const { token } = testUser('export-limit');
  const sites: Record<string, string>[] = [{}, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'none' }];
  for (const site of sites) {
    const res = await exportOf(token, site);
    assert.deepEqual([res.status, await res.json()], [403, { error: 'cross_site_request' }], JSON.stringify(site));
  }
  for (let i = 0; i < ACCOUNT_EXPORT_LIMIT.max; i++) assert.equal((await exportOf(token)).status, 200);
  assert.equal((await exportOf(token)).status, 429);
});

test('borrar la cuenta pide la frase; después no queda fila suya en ninguna tabla y sus credenciales no valen', async () => {
  const owner = await seeded('delete-owner');
  const other = await seeded('delete-other');
  const before = rowsByTable(other.userId);
  const clients = getDb().select({ id: oauthClient.clientId }).from(oauthClient).all().length;
  assert.equal(clients, 2, 'los de la prueba anterior se fueron con sus cuentas');

  assert.equal((await deleteAccount(owner.token, 'borrar')).status, 400);
  assert.deepEqual(await (await deleteAccount(owner.token, 'nope')).json(), { error: ACCOUNT_ERRORS.confirmation });
  const showcase = testUser('delete-readonly');
  getDb().update(authSession).set({ readonly: true }).where(eq(authSession.token, showcase.token)).run();
  assert.equal((await deleteAccount(showcase.token, DELETE_PHRASE.en)).status, 403);
  assert.ok(rowsByTable(owner.userId).users, 'nada se borró aún');
  // una máquina que desvinculó antes: sin codes, tokens ni rh_runner, su cliente solo se liga a él por runner_client
  const unpaired = await pairDaemon(owner.userId);
  const unpair = await app.request(`/api/agent/machines/${unpaired.machine.id}`, { method: 'DELETE', headers: { ...cookie(owner.token), ...WRITE } });
  assert.equal(unpair.status, 200);

  const res = await deleteAccount(owner.token, `  ${DELETE_PHRASE.es.toUpperCase()} `);
  assert.equal(res.status, 204);
  assert.match(res.headers.get('set-cookie') ?? '', new RegExp(`${SESSION_COOKIE}=;`), 'la cookie de sesión se borra');
  const left = rowsByTable(owner.userId);
  assert.deepEqual(Object.keys(left).filter((name) => left[name]! > 0), [], 'ninguna fila suya');
  assert.deepEqual(rowsByTable(other.userId), before, 'lo de otro titular no se toca');
  assert.equal((await app.request('/api/me', { headers: cookie(owner.token) })).status, 401, 'su sesión ya no vale');
  await assert.rejects(owner.daemon.claim(), 'su daemon ya no reclama');
  assert.ok(await other.daemon.claim(), 'el de otro sí');
  assert.equal(getDb().select({ id: oauthClient.clientId }).from(oauthClient).all().length, clients - 1, 'sus clientes dcr, que no usa nadie más, se van');
  assert.equal(getDb().select().from(oauthClient).where(eq(oauthClient.clientId, unpaired.clientId)).all().length, 0, 'también el de la máquina desvinculada');
  assert.ok(await blobs().has(prepareMealPhoto(PHOTO.bytes).sha256), 'el blob que otro cita se queda');

  const ledger = getDb().select().from(deletionLedger).where(eq(deletionLedger.subject, `user:${owner.userId}`)).all();
  assert.deepEqual(ledger.map((row) => row.scope).sort(), ['account', 'ai', 'health', 'hevy']);
  assert.equal(new Set(ledger.map((row) => row.at.getTime())).size, 1, 'un instante para todo el borrado');
  assert.deepEqual(Object.keys(getTableColumns(deletionLedger)).sort(), ['at', 'id', 'scope', 'subject'], 'el ledger no guarda datos personales');
  assert.equal((await deleteAccount(other.token, DELETE_PHRASE.en)).status, 204);
  assert.equal(await blobs().has(prepareMealPhoto(PHOTO.bytes).sha256), false, 'sin nadie que lo cite, el blob se va');
});

// la cuenta ya se borró cuando se borran los blobs: si eso falla, el titular no ve un error y el barrido los recoge
test('si borrar los blobs falla tras el borrado, responde 204 y el barrido los recoge', async (t) => {
  const owner = await seeded('forget-fails');
  const sha = prepareMealPhoto(PHOTO.bytes).sha256;
  t.mock.method((mealPhotos() as unknown as { blobs: BlobStore }).blobs, 'delete', () => Promise.reject(new Error('disco no disponible')));
  assert.equal((await deleteAccount(owner.token, DELETE_PHRASE.en)).status, 204);
  assert.ok(await blobs().has(sha), 'el blob sigue ahí');
  t.mock.restoreAll();
  await mealPhotos().sweep(Date.now());
  assert.equal(await blobs().has(sha), false, 'el barrido lo recoge');
});

// una página que falla corta la transferencia y el log no repite lo que falló: ni los parámetros ni el json guardado
const MARKER_QUOTED = 8;
test('una exportación cortada apunta el tipo del error, nunca su mensaje', async (t) => {
  const owner = await seeded('export-broken');
  // JSON.parse cita el principio de lo que no entiende
  const marker = 'nota privada';
  getDb().update(hevyWorkout).set({ payloadJson: marker }).where(eq(hevyWorkout.userId, owner.userId)).run();
  const logged: string[] = [];
  t.mock.method(process.stderr, 'write', (chunk: string | Uint8Array) => logged.push(String(chunk)) > 0);
  await assert.rejects((await exportOf(owner.token)).text(), 'la transferencia se corta');
  t.mock.restoreAll();
  assert.ok(logged.some((line) => line.includes('exportación cortada: SyntaxError')), logged.join(''));
  assert.ok(!logged.some((line) => line.includes(marker.slice(0, MARKER_QUOTED))), 'sin el json guardado');
  assert.equal((await deleteAccount(owner.token, DELETE_PHRASE.en)).status, 204);
});
