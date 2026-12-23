// rutas de hevy contra la api entera y el hevy falso: oauth (consentimiento, state atado a la sesión, cuenta ya
// enlazada y re-enlace), webhook firmado (hmac, dedupe, 200 sin esperar a hevy), estado, entrenos y desconexión
// con purga completa de lo marcado hevy_derived
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { after, test } from 'node:test';
import { and, eq, isNotNull } from 'drizzle-orm';
import { ACCOUNT_ERRORS, CONSENT_VERSIONS, type ConsentTextResponse, type HevyStatusResponse, type HevyWorkoutsResponse } from '@jevi/contracts';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import { authSession, consents, deletionLedger, hevyConnection, hevyWorkout, routineProposal } from '../db/schema.js';
import { getHevyConnection, listDueHevyConnections } from '../queries/hevy.js';
import { hevySyncIdle, syncHevy } from '../services/hevy/sync.js';
import { createWorkoutEvaluation } from '../queries/workout.js';
import { applyRoutineProposal } from '../services/routines.js';
import { consentRequest, hevyDerivedCounts, hevyTestEnv, TEST_CLIENT, TEST_ORIGIN, testUser, totalOf } from '../testing/hevy-env.js';
import { makeRoutine, makeWorkout } from '../testing/fake-hevy.js';
import { HEVY_POLL, HEVY_RECENT_WORKOUTS, HEVY_ROUTINE_WRITE, HEVY_STATE_COOKIE, HEVY_WEBHOOK_MAX_BYTES, HEVY_WEBHOOK_PATH, SESSION_COOKIE } from '../constants.js';

const { fake, cleanup } = hevyTestEnv('jevi-hevy-routes-');
after(cleanup);

const DAY = 86_400_000;
const now = Date.now();
const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' };
const session = (token: string) => `${SESSION_COOKIE}=${token}`;
const locationOf = (res: Response) => new URL(res.headers.get('location') ?? '', TEST_ORIGIN);

async function start(token: string, query = '', site: string | null = 'same-origin') {
  const res = await app.request(`/api/hevy/oauth/start${query}`, { headers: { cookie: session(token), ...(site ? { 'sec-fetch-site': site } : {}) } });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith(`${HEVY_STATE_COOKIE}=`)) ?? '';
  return { res, state: locationOf(res).searchParams.get('state') ?? '', cookie: cookie.split(';')[0]! };
}

const callback = (cookie: string, query: Record<string, string>) =>
  app.request(`/api/hevy/oauth/callback?${new URLSearchParams(query)}`, { headers: { cookie } });

// flujo completo start → hevy → callback con la cuenta falsa `hevyUser`
async function connect(token: string, hevyUser: string, query = '') {
  const { state, cookie } = await start(token, query);
  const res = await callback(`${session(token)}; ${cookie}`, { code: fake.code(hevyUser), state });
  await hevySyncIdle();
  return locationOf(res);
}

const sign = (body: string, secret = TEST_CLIENT.secret) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
const webhook = (body: string, headers: Record<string, string> = { 'hevy-signature': sign(body) }) =>
  app.request('/api/hevy/webhook', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });

test('start pide el consentimiento de salud y una sesión que escriba; luego redirige a hevy con state en una cookie __Host-', async () => {
  const noConsent = testUser('start-noconsent', { consent: false });
  assert.equal(locationOf((await start(noConsent.token)).res).search, '?error=consent');

  const readonly = testUser('start-readonly');
  getDb().update(authSession).set({ readonly: true }).where(eq(authSession.token, readonly.token)).run();
  assert.equal(locationOf((await start(readonly.token)).res).search, '?error=readonly');

  const { token } = testUser('start-sub');
  const { res, state } = await start(token);
  assert.equal(res.status, 302);
  const url = locationOf(res);
  assert.equal(`${url.origin}${url.pathname}`, 'https://hevy.com/oauth/authorize');
  assert.equal(url.searchParams.get('client_id'), TEST_CLIENT.id);
  assert.equal(url.searchParams.get('redirect_uri'), `${TEST_ORIGIN}/api/hevy/oauth/callback`);
  assert.ok(state.length >= 43);
  const setCookie = res.headers.getSetCookie().find((c) => c.startsWith(`${HEVY_STATE_COOKIE}=`)) ?? '';
  [`${HEVY_STATE_COOKIE}=`, 'Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Max-Age=600'].forEach((part) => assert.ok(setCookie.includes(part), part));
  assert.ok(!/domain=/i.test(setCookie));
});

test('callback: state distinto o ausente, sesión distinta, sin sesión o denegado no enlazan nada', async () => {
  fake.addUser('h-mismatch');
  const a = testUser('mismatch-a');
  const b = testUser('mismatch-b');
  const { state, cookie } = await start(a.token);
  const code = fake.code('h-mismatch');

  assert.equal(locationOf(await callback(`${session(a.token)}; ${cookie}`, { code, state: 'otro' })).search, '?error=state');
  assert.equal(locationOf(await callback(session(a.token), { code, state })).search, '?error=state');
  assert.equal(locationOf(await callback(`${session(b.token)}; ${cookie}`, { code, state })).search, '?error=session');
  assert.equal(locationOf(await callback(cookie, { code, state })).pathname, '/login');
  assert.equal(locationOf(await callback(`${session(a.token)}; ${cookie}`, { error: 'access_denied', state })).search, '?error=denied');
  assert.equal(getHevyConnection(a.userId), null);
  assert.equal(getHevyConnection(b.userId), null);
});

test('start solo desde jevi: cross-site o sin Sec-Fetch-Site → 403; same-origin o none → hevy', async () => {
  const { token } = testUser('site-sub');
  assert.equal((await start(token, '?relink=1', 'cross-site')).res.status, 403);
  assert.equal((await start(token, '?relink=1', 'same-site')).res.status, 403);
  assert.equal((await start(token, '', null)).res.status, 403);
  assert.equal((await start(token, '', 'none')).res.status, 302);
});

test('el state es de un solo uso: repetir el callback, o un code con forma rara, no llega a hevy', async () => {
  fake.addUser('h-replay');
  const { userId, token } = testUser('replay-sub');
  const { state, cookie } = await start(token);
  const tokenCalls = () => fake.count('POST /hevy.com/api/token');
  assert.equal(locationOf(await callback(`${session(token)}; ${cookie}`, { code: 'junk', state })).search, '?error=exchange');
  const before = tokenCalls();
  for (let i = 0; i < 3; i += 1) {
    assert.equal(locationOf(await callback(`${session(token)}; ${cookie}`, { code: `junk-${i}`, state })).search, '?error=state');
  }
  assert.equal(tokenCalls(), before);

  const fresh = await start(token);
  assert.equal(locationOf(await callback(`${session(token)}; ${fresh.cookie}`, { code: 'a b"<script>', state: fresh.state })).search, '?error=exchange');
  assert.equal(tokenCalls(), before);
  assert.equal(getHevyConnection(userId), null);
});

test('start y callback tienen tope por titular', async () => {
  const { token } = testUser('limit-sub');
  for (let i = 0; i < 5; i += 1) assert.equal((await start(token)).res.status, 302);
  assert.equal(locationOf((await start(token)).res).search, '?error=rate_limited');
  for (let i = 0; i < 5; i += 1) assert.equal(locationOf(await callback(session(token), { code: 'c', state: 's' })).search, '?error=state');
  assert.equal(locationOf(await callback(session(token), { code: 'c', state: 's' })).search, '?error=rate_limited');
  const other = testUser('limit-other');
  assert.equal((await start(other.token)).res.status, 302, 'el tope es de cada titular');
});

test('callback: enlaza con los tokens sellados y el hevy_user_id del perfil, y arranca el backfill', async () => {
  fake.addUser('h-ok', 'lifter');
  fake.putWorkout('h-ok', makeWorkout('ok1', now - DAY));
  const { userId, token } = testUser('ok-sub');
  assert.equal((await connect(token, 'h-ok')).search, '?connected=1');
  assert.equal(fake.state.lastTokenForm?.get('redirect_uri'), `${TEST_ORIGIN}/api/hevy/oauth/callback`, 'redirect_uri en el intercambio del code');
  const conn = getHevyConnection(userId)!;
  assert.deepEqual([conn.hevyUserId, conn.username, conn.status], ['h-ok', 'lifter', 'active']);
  assert.ok(conn.accessEnc.startsWith('k1.') && !conn.accessEnc.includes('at-') && !conn.refreshEnc.includes('rt-'));
  assert.ok(conn.eventsWatermark);

  const status = (await (await app.request('/api/hevy', { headers: { cookie: session(token) } })).json()) as HevyStatusResponse;
  assert.equal(status.available && status.healthConsent, true);
  assert.equal(status.connection?.username, 'lifter');
  const { workouts } = (await (await app.request('/api/hevy/workouts', { headers: { cookie: session(token) } })).json()) as HevyWorkoutsResponse;
  assert.equal(workouts[0]?.id, 'ok1');
  assert.deepEqual(workouts[0]?.exercises, ['bench', 'squat']);
  assert.equal(workouts[0]?.url, 'https://hevy.com/workout/ok1');
});

test('entrenos: las páginas los traen todos una vez y en orden, también con el mismo instante; uno por su id; los ajenos, no', async () => {
  const { userId, token } = testUser('pages-sub');
  const total = HEVY_RECENT_WORKOUTS * 2 + 5;
  const stamp = new Date();
  // de tres en tres empiezan a la vez: el corte de página cae dentro de un empate
  const rows = Array.from({ length: total }, (_, i) => ({ userId, id: `pg-${String(i).padStart(3, '0')}`, title: `Entreno ${i}`, startTime: new Date(now - Math.floor(i / 3) * DAY), endTime: null, updatedAt: stamp, payloadJson: '{}', syncedAt: stamp }));
  getDb().insert(hevyWorkout).values(rows).run();
  const read = async (as: string, query = '') => (await (await app.request(`/api/hevy/workouts${query}`, { headers: { cookie: session(as) } })).json()) as HevyWorkoutsResponse;
  const seen: string[] = [];
  let next: string | null = null;
  do {
    const page: HevyWorkoutsResponse = await read(token, next ? `?before=${encodeURIComponent(next)}` : '');
    seen.push(...page.workouts.map((w) => w.id));
    next = page.next;
  } while (next);
  const expected = [...rows].sort((a, b) => b.startTime.getTime() - a.startTime.getTime() || (a.id < b.id ? 1 : -1)).map((row) => row.id);
  assert.deepEqual(seen, expected);
  const jumped = await read(token, `?before=${now - 5 * DAY}`);
  assert.equal(jumped.workouts[0]?.startTime, now - 6 * DAY, 'solo con el instante, lo anterior a él');
  assert.deepEqual((await read(token, '?id=pg-004')).workouts.map((w) => w.title), ['Entreno 4']);
  assert.deepEqual((await read(testUser('pages-other').token, '?id=pg-004')).workouts, []);
  assert.equal((await app.request('/api/hevy/workouts?before=ayer', { headers: { cookie: session(token) } })).status, 400);
});

test('una cuenta de hevy enlazada a otro titular pide confirmar; al confirmar se mueve y el anterior pierde sus datos', async () => {
  fake.addUser('h-shared');
  fake.putWorkout('h-shared', makeWorkout('sh1', now - DAY));
  const first = testUser('shared-first');
  const second = testUser('shared-second');
  await connect(first.token, 'h-shared');
  assert.ok(totalOf(hevyDerivedCounts(first.userId)) > 1);

  assert.equal((await connect(second.token, 'h-shared')).search, '?error=linked_elsewhere');
  assert.equal(getHevyConnection(first.userId)?.hevyUserId, 'h-shared');
  assert.equal(getHevyConnection(second.userId), null);

  assert.equal((await connect(second.token, 'h-shared', '?relink=1')).search, '?connected=1');
  assert.equal(getHevyConnection(second.userId)?.hevyUserId, 'h-shared');
  assert.equal(totalOf(hevyDerivedCounts(first.userId)), 0);
  assert.ok(getDb().select().from(deletionLedger).where(eq(deletionLedger.subject, `user:${first.userId}`)).get());
});

test('webhook: hmac bueno → 200 sin esperar a hevy y el entreno entra; malo o ausente → 401; repetido → una sola descarga', async () => {
  fake.addUser('h-hook');
  fake.putWorkout('h-hook', makeWorkout('hk0', now - 2 * DAY));
  const { userId, token } = testUser('hook-sub');
  await connect(token, 'h-hook');
  fake.putWorkout('h-hook', makeWorkout('hk1', now - DAY));
  const body = JSON.stringify({ type: 'workout.created', workoutId: 'hk1', userId: 'h-hook' });

  assert.equal((await webhook(body, {})).status, 401);
  assert.equal((await webhook(body, { 'hevy-signature': sign(body, 'otro secreto') })).status, 401);
  assert.equal((await webhook(body, { 'hevy-signature': sign(`${body} `) })).status, 401);

  fake.state.workoutDelayMs = 1_000;
  const started = performance.now();
  const ok = await webhook(body);
  assert.equal(ok.status, 200);
  assert.ok(performance.now() - started < 500, 'responde antes de que hevy conteste');
  assert.equal((await webhook(body)).status, 200);
  await hevySyncIdle();
  fake.state.workoutDelayMs = 0;
  assert.equal(fake.count('GET /api.hevyapp.com/v1/workouts/hk1'), 1);
  assert.equal(getDb().select().from(hevyConnection).where(eq(hevyConnection.userId, userId)).get()?.lastActiveAt instanceof Date, true);
  const { workouts } = (await (await app.request('/api/hevy/workouts', { headers: { cookie: session(token) } })).json()) as HevyWorkoutsResponse;
  assert.ok(workouts.some((workout) => workout.id === 'hk1'));

  // un created de un entreno que ya trajo la sync (o una entrega repetida tras un reinicio) no vuelve a pedirse
  assert.equal((await webhook(JSON.stringify({ type: 'workout.created', workoutId: 'hk0', userId: 'h-hook' }))).status, 200);
  await hevySyncIdle();
  assert.equal(fake.count('GET /api.hevyapp.com/v1/workouts/hk0'), 0);

  // firmado pero desconocido, o de una cuenta sin enlazar: 200 y nada que hacer
  const unknown = JSON.stringify({ type: 'workout.deleted', workoutId: 'hk1', userId: 'h-hook' });
  assert.equal((await webhook(unknown)).status, 200);
  const stranger = JSON.stringify({ type: 'workout.created', workoutId: 'x', userId: 'h-nadie' });
  assert.equal((await webhook(stranger)).status, 200);
  await hevySyncIdle();
  assert.equal(fake.count('GET /api.hevyapp.com/v1/workouts/x'), 0);
});

test('webhook: un body chunked sin fin corta en su HEVY_WEBHOOK_MAX_BYTES, sin leer antes el MiB del resto de /api', async () => {
  const chunk = new Uint8Array(1024).fill(0x20);
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({ pull: (ctrl) => ctrl.enqueue((pulled += chunk.length, chunk)) });
  const res = await app.request(HEVY_WEBHOOK_PATH, { method: 'POST', body, duplex: 'half' } as RequestInit);
  assert.equal(res.status, 413);
  assert.ok(pulled <= HEVY_WEBHOOK_MAX_BYTES + 4 * chunk.length, `leídos ${pulled}`);
});

test('desconectar purga toda fila hevy_derived del titular en la petición, aunque haya una sync en vuelo', async () => {
  fake.addUser('h-purge');
  // una rutina con dos entrenos al tope de su rango: deja una propuesta de cambio de rutina
  fake.setRoutines('h-purge', [makeRoutine('rp', [{ template: 'BENCH', weightKg: 100, repMin: 3, repMax: 5 }], { notes: 'nota' })]);
  fake.putWorkout('h-purge', makeWorkout('p0', now - 3 * DAY));
  fake.putWorkout('h-purge', makeWorkout('p1', now - DAY));
  fake.setMeasurements('h-purge', [{ date: new Date(now).toISOString().slice(0, 10), weight_kg: 81 }]);
  const { userId, token } = testUser('purge-sub');
  const other = testUser('purge-other');
  fake.addUser('h-purge-other');
  fake.putWorkout('h-purge-other', makeWorkout('po1', now - DAY));
  await connect(token, 'h-purge');
  await connect(other.token, 'h-purge-other');
  createWorkoutEvaluation(userId, 'p1', 'button');
  assert.ok(Object.values(hevyDerivedCounts(userId)).filter((n) => n > 0).length >= 7);
  assert.equal(hevyDerivedCounts(userId).routine_proposal, 1);
  assert.equal(hevyDerivedCounts(userId).workout_evaluation, 1, 'la evaluación de un entreno nace hevy_derived');
  // aplicada: guarda la rutina de antes del PUT y la del re-GET
  const proposal = getDb().select().from(routineProposal).where(eq(routineProposal.userId, userId)).get()!;
  process.env.HEVY_ROUTINE_WRITE = HEVY_ROUTINE_WRITE.on;
  const applied = await applyRoutineProposal(userId, { id: proposal.id, updatedAt: proposal.updatedAt.getTime() });
  delete process.env.HEVY_ROUTINE_WRITE;
  assert.ok('proposal' in applied && applied.proposal.status === 'applied');
  const written = getDb().select().from(routineProposal).where(eq(routineProposal.id, proposal.id)).get()!;
  assert.ok(written.hevyBeforeJson && written.hevyResponseJson);

  // un webhook deja una sync esperando a hevy mientras llega la desconexión
  fake.putWorkout('h-purge', makeWorkout('p2', now));
  fake.state.workoutDelayMs = 200;
  const body = JSON.stringify({ type: 'workout.created', workoutId: 'p2', userId: 'h-purge' });
  assert.equal((await webhook(body)).status, 200);

  assert.equal((await app.request('/api/hevy/disconnect', { method: 'POST', headers: { cookie: session(token) } })).status, 403);
  const res = await app.request('/api/hevy/disconnect', { method: 'POST', headers: { cookie: session(token), ...SAME_ORIGIN } });
  assert.equal(res.status, 204);
  await hevySyncIdle();
  fake.state.workoutDelayMs = 0;

  assert.deepEqual(Object.entries(hevyDerivedCounts(userId)).filter(([, n]) => n > 0), []);
  assert.equal(getDb().select().from(routineProposal).where(isNotNull(routineProposal.hevyBeforeJson)).all().length, 0, 'ni la rutina de antes del PUT');
  assert.equal(getHevyConnection(userId), null);
  assert.ok(totalOf(hevyDerivedCounts(other.userId)) > 0, 'lo de otro titular sigue');
  assert.ok(getDb().select().from(deletionLedger).where(eq(deletionLedger.subject, `user:${userId}`)).get());
  const status = (await (await app.request('/api/hevy', { headers: { cookie: session(token) } })).json()) as HevyStatusResponse;
  assert.equal(status.connection, null);
});

// el servidor sirve el texto que se consiente y calcula su sha256: lo que queda prueba qué texto se mostró, en qué idioma
test('consentir exige la versión vigente y el sha256 del texto servido; después el estado lo refleja', async () => {
  const { userId, token } = testUser('consent-sub', { consent: false });
  const post = (body: unknown) =>
    app.request('/api/consents', { method: 'POST', headers: { cookie: session(token), ...SAME_ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const text = async (kind: string, locale: string) => (await app.request(`/api/consents/text?kind=${kind}&locale=${locale}`, { headers: { cookie: session(token) } })).json() as Promise<ConsentTextResponse>;
  const served = await text('health_data', 'es');
  assert.equal(served.version, CONSENT_VERSIONS.health_data);
  assert.equal(served.textSha256, createHash('sha256').update(served.paragraphs.join('\n\n')).digest('hex'), 'el sha256 es el de los párrafos servidos');
  assert.ok(served.paragraphs.at(-1)!.startsWith('Consiento explícitamente'), 'en el idioma pedido');
  assert.notEqual((await text('health_data', 'en')).textSha256, served.textSha256);
  assert.notEqual((await text('ai_processing', 'es')).textSha256, served.textSha256);
  assert.equal((await app.request('/api/consents/text?kind=marketing&locale=es', { headers: { cookie: session(token) } })).status, 400, 'sin texto que consentir');

  assert.equal((await post({ ...consentRequest('health_data', 'es'), version: 'otra' })).status, 400);
  assert.equal((await post({ ...consentRequest('health_data', 'es'), textSha256: 'xyz' })).status, 400);
  assert.equal((await post({ ...consentRequest('health_data', 'es'), locale: 'fr' })).status, 400);
  const stale = await post({ ...consentRequest('health_data', 'es'), textSha256: 'b'.repeat(64) });
  assert.equal(stale.status, 409, 'un sha256 que no es el del texto vigente: el texto cambió');
  assert.deepEqual(await stale.json(), { error: ACCOUNT_ERRORS.consentTextChanged });
  assert.equal((await post(consentRequest('health_data', 'es'))).status, 204);
  const stored = getDb().select().from(consents).where(and(eq(consents.userId, userId), eq(consents.kind, 'health_data'))).get()!;
  assert.deepEqual([stored.textSha256, stored.locale], [served.textSha256, 'es']);
  const status = (await (await app.request('/api/hevy', { headers: { cookie: session(token) } })).json()) as HevyStatusResponse;
  assert.equal(status.healthConsent, true);
});

test('retirar el consentimiento de salud desconecta y purga todo lo de hevy en la misma petición', async () => {
  fake.addUser('h-withdraw');
  fake.putWorkout('h-withdraw', makeWorkout('wd1', now - DAY));
  fake.setMeasurements('h-withdraw', [{ date: new Date(now).toISOString().slice(0, 10), weight_kg: 80 }]);
  const { userId, token } = testUser('withdraw-sub');
  await connect(token, 'h-withdraw');
  assert.ok(totalOf(hevyDerivedCounts(userId)) > 2);
  const withdraw = (body: unknown) =>
    app.request('/api/consents/withdraw', { method: 'POST', headers: { cookie: session(token), ...SAME_ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  assert.equal((await withdraw({ kind: 'otro' })).status, 400);
  assert.equal((await withdraw({ kind: 'health_data' })).status, 204);
  assert.deepEqual(Object.entries(hevyDerivedCounts(userId)).filter(([, n]) => n > 0), []);
  assert.equal(getDb().select().from(routineProposal).where(isNotNull(routineProposal.hevyBeforeJson)).all().length, 0, 'ni la rutina de antes del PUT');
  assert.equal(getHevyConnection(userId), null);
  assert.ok(getDb().select().from(deletionLedger).where(eq(deletionLedger.subject, `user:${userId}`)).get());
  const status = (await (await app.request('/api/hevy', { headers: { cookie: session(token) } })).json()) as HevyStatusResponse;
  assert.deepEqual([status.healthConsent, status.connection], [false, null]);
});

test('sin consentimiento vigente (uno de una versión anterior no cuenta) ni se sondea, ni se sincroniza, ni se atiende el webhook', async () => {
  fake.addUser('h-stale');
  fake.putWorkout('h-stale', makeWorkout('st1', now - DAY));
  const { userId, token } = testUser('stale-sub');
  await connect(token, 'h-stale');
  getDb().update(consents).set({ version: 'draft-anterior' }).where(eq(consents.userId, userId)).run();
  getDb().update(hevyConnection).set({ lastSyncAt: new Date(0) }).where(eq(hevyConnection.userId, userId)).run();

  assert.ok(!listDueHevyConnections(Date.now(), HEVY_POLL).includes(userId));
  const status = (await (await app.request('/api/hevy', { headers: { cookie: session(token) } })).json()) as HevyStatusResponse;
  assert.equal(status.healthConsent, false);
  const calls = fake.calls.length;
  await syncHevy(userId);
  fake.putWorkout('h-stale', makeWorkout('st2', now));
  assert.equal((await webhook(JSON.stringify({ type: 'workout.created', workoutId: 'st2', userId: 'h-stale' }))).status, 200);
  await hevySyncIdle();
  assert.equal(fake.calls.length, calls, 'nada llega a hevy');
  assert.equal(locationOf((await start(token)).res).search, '?error=consent');
});
