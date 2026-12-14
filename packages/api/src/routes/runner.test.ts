// el host de runners de verdad (createRunnerHost + oauth-as sobre las tablas rh_* y oauth_*) por http, como lo ve un
// duckhunt-runner: discovery, el consent con la sesión de jevi (sin sesión o de solo lectura no vincula), el cable v0
// y el /mcp con el token per-run. los consentimientos se miran en el claim, en cada adjunto y al arrancar; el kit cierra
// el segmento pasado su tope (failed) y la estimación caduca; el run se marca hevy_derived con su primer dato de hevy;
// los topes por run (una respuesta, códigos de barras); la carrera de off con una purga; las purgas se llevan los runs
// con su feed y las fotos; y un error interno sale sin detalles
import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, count, eq, isNotNull } from 'drizzle-orm';
import { RH_CLOSE_REASON, RUN_SEGMENT_GRACE_MS, RUN_STATUS } from '@platform/runner-host';
import { OAUTH_BODY_MAX_BYTES, OAUTH_PATH, TOKEN_PER_IP_PER_HOUR, WELL_KNOWN_PATH } from '@platform/oauth-as';
import { AGENT_RUN_EVENT_KIND, V0_FEATURE, V0_LEASE_REASON, V0_OPTIONAL_ENDPOINT, V0_RESULT_STATUS, V0_RUNNER_STATE } from '@platform/runner-protocol';
import { AI_PROCESSING_CONSENT, MEAL_PHOTO_FIELD, RUNNER_PAGE_PARAM, RUNNER_PAGES } from '@jevi/contracts';
import app from '../app.js';
import { config } from '../config.js';
import { getDb } from '../db/connection.js';
import { agentFoodRef, authSession, consents, mealEstimate, mealPhoto, oauthAccessToken, offSeen, rhEvent, rhRun, weightEntry } from '../db/schema.js';
import { listRunnerNotices } from '../queries/agent.js';
import { getMealEstimate } from '../queries/meal-estimates.js';
import { mealPhotos } from '../services/agent/photos.js';
import { cancelUnconsentedRuns } from '../services/agent/revoke.js';
import { runnerHost } from '../services/agent/runner.js';
import { disconnectHevy } from '../services/hevy/connect.js';
import { connectHevyRow, grantAiConsent, PHOTO } from '../testing/agent-env.js';
import { testUser } from '../testing/hevy-env.js';
import { nutritionTestEnv, offProduct, TEST_ORIGIN } from '../testing/nutrition-env.js';
import { authorizeClient, mcpRpc, pairDaemon, SUBSCRIPTION, type TestDaemon } from '../testing/runner-daemon.js';
import { MCP_INTERNAL_ERROR } from '../mcp/errors.js';
import {
  AGENT_BARCODE_LIMIT,
  AGENT_DISCOVERY_FEATURES,
  AGENT_KIND,
  AGENT_MCP,
  AGENT_RUNNER_WELL_KNOWN_PATH,
  AGENT_TOOL,
  MEAL_PHOTO,
  SESSION_COOKIE,
} from '../constants.js';

const { off, cleanup } = nutritionTestEnv('jevi-runner-');
after(() => {
  delete process.env.HEVY_AI_APPROVAL;
  cleanup();
});

const DAY = '2026-12-10';
const EAN = '8410188012092';
const LAPSED_VERSION = '0';
const WRITE = { 'sec-fetch-site': 'same-origin' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const runRow = (publicId: string) => getDb().select().from(rhRun).where(eq(rhRun.publicId, publicId)).get();
// el segmento pasó su tope y la gracia del informe del daemon
const overdue = (publicId: string) =>
  getDb()
    .update(rhRun)
    .set({ deadlineAt: new Date(Date.now() - RUN_SEGMENT_GRACE_MS - 1) })
    .where(eq(rhRun.publicId, publicId))
    .run();
// la ip que oauth-as lee tras nginx-proxy
const REAL_IP_HEADER = 'x-real-ip';
const lapseAiConsent = (userId: number) =>
  getDb().update(consents).set({ version: LAPSED_VERSION }).where(and(eq(consents.userId, userId), eq(consents.kind, AI_PROCESSING_CONSENT))).run();

function uploadPhoto(token: string, bytes: Uint8Array = PHOTO.bytes, type = PHOTO.mimeType) {
  const form = new FormData();
  form.set('localDate', DAY);
  form.set('slot', 'lunch');
  form.set(MEAL_PHOTO_FIELD, new File([Buffer.from(bytes)], 'IMG_0001.png', { type }));
  return app.request('/api/meal-estimates/photo', { method: 'POST', headers: { ...cookie(token), ...WRITE }, body: form });
}

// titular con salud e ia y un daemon vinculado por oauth y confirmado («es mi ordenador»)
async function agentUser(sub: string) {
  const user = testUser(sub);
  grantAiConsent(user.userId);
  const daemon = await pairDaemon(user.userId);
  assert.equal((await send(user.token, 'POST', `/api/agent/machines/${daemon.machine.id}/confirm`)).status, 200);
  return { ...user, daemon };
}

async function claimRun(daemon: TestDaemon) {
  const { run } = await daemon.claim();
  assert.ok(run, 'hay un run que reclamar');
  return { run, token: run.mcpServers[0]!.token };
}

async function call(token: string, name: string, args: object = {}) {
  const { status, body } = await mcpRpc(token, 'tools/call', { name, arguments: args });
  assert.equal(status, 200);
  const result = body!.result!;
  const text = result.content.map((block) => block.text ?? '').join('');
  return result.isError ? { ok: false as const, text } : { ok: true as const, data: text ? JSON.parse(text) : null, content: result.content };
}

test('discovery y metadatos oauth: mismo origen, el mcp como recurso protegido y las features de 0.57', async () => {
  const discovery = (await (await app.request(`${TEST_ORIGIN}${AGENT_RUNNER_WELL_KNOWN_PATH}`)).json()) as Record<string, any>;
  assert.deepEqual([...discovery.features].sort(), [...AGENT_DISCOVERY_FEATURES].sort());
  assert.equal(discovery.endpoints.attachment, V0_OPTIONAL_ENDPOINT.attachment);
  const as = (await (await app.request(`${TEST_ORIGIN}${WELL_KNOWN_PATH.authorizationServer}`)).json()) as Record<string, string>;
  assert.equal(as.issuer, TEST_ORIGIN);
  const resource = await app.request(`${TEST_ORIGIN}${WELL_KNOWN_PATH.protectedResource}${AGENT_MCP.path}`);
  assert.equal(resource.status, 200);
  assert.deepEqual(await resource.json(), { resource: `${TEST_ORIGIN}${AGENT_MCP.path}`, bearer_methods_supported: ['header'] }, 'sin servidor de autorización');
  const denied = await app.request(`${TEST_ORIGIN}${AGENT_MCP.path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(denied.status, 401);
  const metadata = /resource_metadata="([^"]+)"/.exec(denied.headers.get('www-authenticate') ?? '')?.[1] ?? '';
  assert.equal(metadata, `${TEST_ORIGIN}${WELL_KNOWN_PATH.protectedResource}${AGENT_MCP.path}`);
  assert.equal((await app.request(metadata)).status, 200, 'el resource_metadata del 401 resuelve');
});

test('vincular: sin sesión o con una de solo lectura, el consent no tiene titular; la pantalla es la de la spa', async () => {
  const reg = await app.request(`${TEST_ORIGIN}${OAUTH_PATH.register}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'duckhunt-runner', redirect_uris: ['http://127.0.0.1:43123/callback'] }),
  });
  const { client_id } = (await reg.json()) as { client_id: string };
  const query = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: 'http://127.0.0.1:43123/callback',
    code_challenge: 'a'.repeat(43),
    code_challenge_method: 'S256',
    resource: `${TEST_ORIGIN}/api/runner`,
  });
  const start = await app.request(`${TEST_ORIGIN}${OAUTH_PATH.authorize}?${query}`);
  const page = new URL(start.headers.get('location') ?? '', TEST_ORIGIN);
  assert.equal(page.pathname, RUNNER_PAGES.consent);
  const detailPath = `${TEST_ORIGIN}${OAUTH_PATH.request.replace(':id', page.searchParams.get(RUNNER_PAGE_PARAM.request) ?? '')}`;
  const anonymous = (await (await app.request(detailPath)).json()) as { user: unknown; client: { name: string; registeredAt: number }; csrf: unknown };
  assert.deepEqual([anonymous.user, anonymous.csrf, anonymous.client.name], [null, null, 'duckhunt-runner']);
  assert.ok(anonymous.client.registeredAt > 0, 'la edad del registro dcr viaja para la pantalla');

  const showcase = testUser('runner-readonly');
  getDb().update(authSession).set({ readonly: true }).where(eq(authSession.userId, showcase.userId)).run();
  const asShowcase = (await (await app.request(detailPath, { headers: cookie(showcase.token) })).json()) as { user: unknown };
  assert.equal(asShowcase.user, null, 'una sesión de solo lectura no vincula');

  // el mcp no se pide por /authorize: su token solo sale de un claim
  const forMcp = new URLSearchParams({ ...Object.fromEntries(query), resource: `${TEST_ORIGIN}${AGENT_MCP.path}` });
  const refused = await app.request(`${TEST_ORIGIN}${OAUTH_PATH.authorize}?${forMcp}`);
  assert.equal(refused.status, 400);
  assert.equal(((await refused.json()) as { error: string }).error, 'invalid_target');

  // la pantalla out-of-band, también de la spa
  const oob = await app.request(`${TEST_ORIGIN}${OAUTH_PATH.oob}?code=abc`);
  assert.equal(new URL(oob.headers.get('location') ?? '', TEST_ORIGIN).pathname, RUNNER_PAGES.code);
});

test('una foto de punta a punta: subida, claim con adjuntos, bajada por el cable, get_meal_photo por /mcp', async () => {
  const user = await agentUser('runner-photo');
  const upload = await uploadPhoto(user.token);
  assert.equal(upload.status, 202, await upload.clone().text());
  const { run, token } = await claimRun(user.daemon);
  assert.deepEqual(
    run.attachments?.files.map((f) => f.name),
    [PHOTO.name],
    'el nombre lo pone jevi, nunca el del fichero subido',
  );
  assert.ok(!run.prompt.includes('IMG_0001'));
  assert.equal(run.effort, AGENT_KIND.meal.effort);
  const listed = await mcpRpc(token, 'tools/list');
  assert.ok(listed.body?.result?.tools?.some((tool) => tool.name === AGENT_TOOL.getMealPhoto));
  const downloaded = await user.daemon.attachment(run.id, 1);
  assert.deepEqual(downloaded?.bytes, PHOTO.bytes);
  const photo = await call(token, AGENT_TOOL.getMealPhoto);
  assert.ok(photo.ok);
  assert.deepEqual(
    photo.content?.map((block) => block.type),
    ['image'],
  );
  assert.equal((await mcpRpc(user.daemon.bearer, 'tools/list')).status, 401, 'el bearer del daemon no abre el mcp');
});

test('la subida rechaza por los bytes: otro tipo 415, demasiado grande 413, rota 422', async () => {
  const user = await agentUser('runner-photo-errors');
  const gif = new Uint8Array(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64'));
  assert.deepEqual([(await uploadPhoto(user.token, gif, 'image/png')).status], [415]);
  assert.equal((await uploadPhoto(user.token, new Uint8Array(Buffer.from('hola'))))!.status, 415);
  assert.equal((await uploadPhoto(user.token, PHOTO.bytes.slice(0, 30))).status, 422);
  assert.equal((await uploadPhoto(user.token, new Uint8Array(9 * 1024 * 1024))).status, 413);
  assert.equal(getDb().select({ n: count() }).from(mealPhoto).where(eq(mealPhoto.userId, user.userId)).get()?.n, 0);
});

test('un consentimiento caducado (versión nueva) no se reclama, cierra los adjuntos y el arranque cancela sus runs', async () => {
  const user = await agentUser('runner-lapse');
  assert.equal((await uploadPhoto(user.token)).status, 202);
  lapseAiConsent(user.userId);
  const idle = await user.daemon.claim();
  assert.deepEqual([idle.run, idle.state], [null, V0_RUNNER_STATE.idle], 'choose lo declina');

  grantAiConsent(user.userId);
  const { run, token } = await claimRun(user.daemon);
  lapseAiConsent(user.userId);
  assert.equal(await user.daemon.attachment(run.id, 1), null, 'la bajada mira otra vez los consentimientos');
  assert.equal((await call(token, AGENT_TOOL.getMealPhoto)).ok, false);
  assert.ok(cancelUnconsentedRuns() >= 1);
  assert.equal(runRow(run.id)?.status, RUN_STATUS.canceled);
  assert.equal((await mcpRpc(token, 'tools/list')).status, 401, 'cancelar revoca el token');
});

test('un segmento pasado de su tope lo cierra el kit como failed: sin tools, el latido o el barrido, y la estimación caduca', async () => {
  const user = await agentUser('runner-timeout');
  assert.equal((await send(user.token, 'POST', '/api/agent/ping')).status, 202);
  const { run, token } = await claimRun(user.daemon);
  assert.ok((await call(token, AGENT_TOOL.getContext)).ok);
  overdue(run.id);
  assert.equal((await mcpRpc(token, 'tools/list')).status, 401, 'principal() ya no lo da');
  assert.deepEqual(await user.daemon.lease(run.id, { segment: run.segment }), { cancel: true, reason: V0_LEASE_REASON.closed });
  assert.deepEqual([runRow(run.id)?.status, runRow(run.id)?.error], [RUN_STATUS.failed, RH_CLOSE_REASON.timeout]);
  const view = (await (await app.request('/api/agent', { headers: cookie(user.token) })).json()) as { ping: { status: string } | null };
  assert.equal(view.ping?.status, 'failed');

  // el barrido cierra uno que sigue latiendo: la estimación sin propuesta caduca
  const meal = await send(user.token, 'POST', '/api/meal-estimates', { localDate: DAY, slot: 'lunch', input: 'text', text: 'un yogur' });
  const { id } = (await meal.json()) as { id: number };
  const claimed = await claimRun(user.daemon);
  overdue(claimed.run.id);
  assert.ok(runnerHost.sweep().timedOut >= 1);
  assert.deepEqual([runRow(claimed.run.id)?.status, getMealEstimate(user.userId, id)?.status], [RUN_STATUS.failed, 'expired']);
});

test('topes por run: una sola respuesta, y los códigos de barras con su propio límite', async () => {
  const user = await agentUser('runner-caps');
  assert.equal((await send(user.token, 'POST', '/api/agent/ping')).status, 202);
  const ping = await claimRun(user.daemon);
  assert.ok((await call(ping.token, AGENT_TOOL.reply, { text: 'listo' })).ok);
  const again = await call(ping.token, AGENT_TOOL.reply, { text: 'otra' });
  assert.ok(!again.ok && again.text.includes('one reply per run'));
  await user.daemon.result(ping.run.id, { segment: ping.run.segment, status: V0_RESULT_STATUS.done, result: 'ok', model: 'claude-haiku-4-5' });
  assert.equal((await mcpRpc(ping.token, 'tools/list')).status, 401, 'el token per-run muere con su result');

  off.put(EAN, offProduct('Yogur griego natural', 120, 6, 4, 10));
  const meal = await send(user.token, 'POST', '/api/meal-estimates', { localDate: DAY, slot: 'lunch', input: 'text', text: 'un yogur' });
  assert.equal(meal.status, 202);
  const { token } = await claimRun(user.daemon);
  for (let i = 0; i < AGENT_BARCODE_LIMIT.max; i++) assert.ok((await call(token, AGENT_TOOL.barcodeLookup, { ean: EAN })).ok, `búsqueda ${i + 1}`);
  const capped = await call(token, AGENT_TOOL.barcodeLookup, { ean: EAN });
  assert.ok(!capped.ok && capped.text.includes(`${AGENT_BARCODE_LIMIT.max} barcode lookups per run`));
});

test('carrera de off: una purga durante la espera gana y nada se apunta como visto', async () => {
  const user = await agentUser('runner-race');
  const ean = '8480000160164';
  off.put(ean, offProduct('Leche entera', 65, 3, 4.7, 3.6));
  assert.equal((await send(user.token, 'POST', '/api/meal-estimates', { localDate: DAY, slot: 'lunch', input: 'text', text: 'leche' })).status, 202);
  const { token } = await claimRun(user.daemon);
  off.during(() => send(user.token, 'POST', '/api/consents/withdraw', { kind: 'ai_processing' }));
  const raced = await mcpRpc(token, 'tools/call', { name: AGENT_TOOL.barcodeLookup, arguments: { ean } });
  assert.ok(raced.status === 401 || raced.body?.result?.isError, 'la llamada no devuelve el producto');
  assert.equal(getDb().select({ n: count() }).from(offSeen).where(eq(offSeen.userId, user.userId)).get()?.n, 0);
  assert.equal(getDb().select({ n: count() }).from(agentFoodRef).where(eq(agentFoodRef.userId, user.userId)).get()?.n, 0);

  // la ruta http del escaneo (j3), igual con el de salud
  const scanner = testUser('runner-race-http');
  const other = '8480000999993';
  off.put(other, offProduct('Pan de molde', 250, 9, 45, 3));
  off.during(() => send(scanner.token, 'POST', '/api/consents/withdraw', { kind: 'health_data' }));
  assert.equal((await app.request(`/api/foods/barcode?ean=${other}`, { headers: cookie(scanner.token) })).status, 403);
  assert.equal(getDb().select({ n: count() }).from(offSeen).where(eq(offSeen.userId, scanner.userId)).get()?.n, 0);
});

test('hevy_derived: lo marca la primera tool que da un dato de hevy, y desconectar hevy se lleva ese run', async () => {
  process.env.HEVY_AI_APPROVAL = 'standing';
  const user = await agentUser('runner-hevy');
  connectHevyRow(user.userId);
  getDb().insert(weightEntry).values({ userId: user.userId, localDate: DAY, kg: 81.3, fatPct: null, source: 'hevy', hevyDerived: true, updatedAt: new Date() }).run();
  assert.equal((await send(user.token, 'POST', '/api/meal-estimates', { localDate: DAY, slot: 'lunch', input: 'text', text: 'arroz' })).status, 202);
  const { run, token } = await claimRun(user.daemon);
  assert.equal(runRow(run.id)?.hevyDerived, false);
  assert.ok((await call(token, AGENT_TOOL.getContext)).ok);
  assert.equal(runRow(run.id)?.hevyDerived, false, 'nada de hevy todavía');
  const day = await call(token, AGENT_TOOL.getDayLog, { date: DAY });
  assert.ok(day.ok && day.data.weight.kg === 81.3);
  assert.equal(runRow(run.id)?.hevyDerived, true);
  disconnectHevy(user.userId);
  assert.equal(runRow(run.id), undefined, 'la purga de hevy borra el run que vio sus datos');
  assert.equal((await mcpRpc(token, 'tools/list')).status, 401);
});

test('retirar ia cancela antes de purgar: el run, su feed y la foto se van, y el token deja de servir', async () => {
  const user = await agentUser('runner-purge');
  assert.equal((await uploadPhoto(user.token)).status, 202);
  const { run, token } = await claimRun(user.daemon);
  const sent = await user.daemon.events(run.id, { segment: run.segment, events: [{ seq: 1, kind: AGENT_RUN_EVENT_KIND.text, body: 'mirando la foto' }] });
  assert.equal(sent.status, 200);
  const runId = runRow(run.id)!.id;
  assert.equal(getDb().select({ n: count() }).from(rhEvent).where(eq(rhEvent.runId, runId)).get()?.n, 1);
  assert.equal((await send(user.token, 'POST', '/api/consents/withdraw', { kind: 'ai_processing' })).status, 204);
  assert.equal(runRow(run.id), undefined);
  assert.equal(getDb().select({ n: count() }).from(rhEvent).where(eq(rhEvent.runId, runId)).get()?.n, 0, 'el feed cae en cascada');
  assert.equal(getDb().select({ n: count() }).from(mealPhoto).where(eq(mealPhoto.userId, user.userId)).get()?.n, 0);
  assert.equal((await mcpRpc(token, 'tools/list')).status, 401);
  assert.equal((await user.daemon.lease(run.id, { segment: run.segment }).catch(() => null))?.cancel ?? true, true);
});

test('un error interno de una tool (el almacén falla) sale como «internal error», sin rutas ni detalles', async () => {
  const user = await agentUser('runner-internal');
  assert.equal((await uploadPhoto(user.token)).status, 202);
  const { token } = await claimRun(user.daemon);
  const sha = mealPhotos().attachments(user.userId, runnerHost.runs.list(user.userId)[0]!.subjectId!)[0]!.sha256;
  const blob = join(config.mediaDir, sha.slice(0, 2), sha.slice(2, 4), sha);
  rmSync(blob);
  mkdirSync(blob);
  try {
    const failed = await call(token, AGENT_TOOL.getMealPhoto);
    assert.deepEqual(failed, { ok: false, text: MCP_INTERNAL_ERROR });
  } finally {
    rmSync(blob, { recursive: true });
  }
});

test('una máquina sin adjuntos (anterior a 0.57) sale como «actualiza» y no reclama nada', async () => {
  const user = testUser('runner-no-attachments');
  grantAiConsent(user.userId);
  const daemon = await pairDaemon(user.userId, { features: AGENT_DISCOVERY_FEATURES.filter((f) => f !== V0_FEATURE.attachments) });
  assert.equal((await send(user.token, 'POST', `/api/agent/machines/${daemon.machine.id}/confirm`)).status, 200);
  assert.equal((await send(user.token, 'POST', '/api/agent/ping')).status, 202);
  assert.equal((await daemon.claim()).run, null);
  const view = (await (await app.request('/api/agent', { headers: cookie(user.token) })).json()) as { machines: { missingFeatures: string[] }[] };
  assert.deepEqual(view.machines[0]?.missingFeatures, [V0_FEATURE.attachments]);
});

test('un consent nuevo para un cliente ya vinculado lo desvincula: la cadena vieja muere y el claim nuevo nace pending, con su aviso', async () => {
  const user = await agentUser('runner-reconsent');
  const first = user.daemon.machine;
  assert.deepEqual(
    listRunnerNotices(user.userId).map((notice) => notice.runnerId),
    [first.id],
  );
  // el client_id es público: otro empieza el authorize con el suyo y su propio pkce, y el titular aprueba
  const again = await pairDaemon(user.userId, SUBSCRIPTION, await authorizeClient(user.userId, user.daemon.clientId));
  assert.notEqual(again.machine.id, first.id);
  assert.equal(again.machine.confirmedAt, null, '«es mi ordenador» otra vez');
  assert.equal((await again.claim()).state, V0_RUNNER_STATE.paused);
  assert.deepEqual(
    listRunnerNotices(user.userId).map((notice) => notice.runnerId),
    [again.machine.id],
  );
  await assert.rejects(user.daemon.claim(), 'el bearer de la cadena vieja ya no vale');
});

test('/oauth/*: el tope de cuerpo de oauth-as (413 invalid_request) y /oauth/token con cupo por ip (429)', async () => {
  const big = 'x'.repeat(OAUTH_BODY_MAX_BYTES);
  const form = { 'content-type': 'application/x-www-form-urlencoded' };
  const register = await app.request(`${TEST_ORIGIN}${OAUTH_PATH.register}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: big, redirect_uris: ['http://127.0.0.1:43123/callback'] }),
  });
  assert.deepEqual([register.status, ((await register.json()) as { error: string }).error], [413, 'invalid_request']);
  const token = await app.request(`${TEST_ORIGIN}${OAUTH_PATH.token}`, { method: 'POST', headers: form, body: `grant_type=refresh_token&refresh_token=${big}` });
  assert.deepEqual([token.status, ((await token.json()) as { error: string }).error], [413, 'invalid_request']);

  const attempt = (ip: string) =>
    app.request(`${TEST_ORIGIN}${OAUTH_PATH.token}`, { method: 'POST', headers: { ...form, [REAL_IP_HEADER]: ip }, body: 'grant_type=refresh_token&refresh_token=nope&client_id=nope' });
  for (let i = 0; i < TOKEN_PER_IP_PER_HOUR; i++) assert.notEqual((await attempt('203.0.113.7')).status, 429, `intento ${i + 1}`);
  assert.equal((await attempt('203.0.113.7')).status, 429);
  assert.notEqual((await attempt('203.0.113.8')).status, 429, 'otra ip, otro cupo');
});

test('la foto mira consentimiento, runner y cupo antes de leer el cuerpo, y las subidas tienen tope por titular', async () => {
  const oversized = new Uint8Array(MEAL_PHOTO.bodyBytes + 1);
  const lone = testUser('runner-photo-gate');
  assert.equal((await uploadPhoto(lone.token, oversized)).status, 403, 'sin ia, antes que el 413');
  grantAiConsent(lone.userId);
  assert.equal((await uploadPhoto(lone.token, oversized)).status, 409, 'sin runner, antes que el 413');

  const user = await agentUser('runner-photo-limit');
  const broken = new Uint8Array(Buffer.from('hola'));
  for (let i = 0; i < MEAL_PHOTO.uploadLimit.max; i++) assert.equal((await uploadPhoto(user.token, broken)).status, 415);
  assert.equal((await uploadPhoto(user.token)).status, 429, 'las rechazadas también cuentan');
});

test('una retirada mientras se guarda la foto: ni run ni estimación', async () => {
  const user = await agentUser('runner-photo-withdraw');
  const store = mealPhotos();
  const save = store.save.bind(store);
  store.save = async (...args) => {
    await save(...args);
    assert.equal((await send(user.token, 'POST', '/api/consents/withdraw', { kind: 'ai_processing' })).status, 204);
  };
  try {
    assert.equal((await uploadPhoto(user.token)).status, 403);
  } finally {
    Reflect.deleteProperty(store, 'save');
  }
  assert.deepEqual(runnerHost.runs.list(user.userId), []);
  assert.equal(getDb().select({ n: count() }).from(mealEstimate).where(eq(mealEstimate.userId, user.userId)).get()?.n, 0);
});

test('el token per-run vive el tope de su segmento más la gracia, y pasado el tope el adjunto no baja', async () => {
  const user = await agentUser('runner-run-token');
  assert.equal((await uploadPhoto(user.token)).status, 202);
  const before = Date.now();
  const { run } = await claimRun(user.daemon);
  const issued = getDb()
    .select({ expiresAt: oauthAccessToken.expiresAt })
    .from(oauthAccessToken)
    .where(and(eq(oauthAccessToken.userId, user.userId), isNotNull(oauthAccessToken.runId)))
    .get();
  const ttl = AGENT_KIND.meal.timeoutMs + RUN_SEGMENT_GRACE_MS;
  assert.ok(issued && issued.expiresAt.getTime() >= before + ttl && issued.expiresAt.getTime() <= Date.now() + ttl);
  assert.ok(await user.daemon.attachment(run.id, 1));
  overdue(run.id);
  assert.equal(await user.daemon.attachment(run.id, 1), null);
});

test('el detalle de un consent pendiente no deja su id en el access log, y la pantalla lo recibe con nombre de secreto', async () => {
  const reg = await app.request(`${TEST_ORIGIN}${OAUTH_PATH.register}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'duckhunt-runner', redirect_uris: ['http://127.0.0.1:43123/callback'] }),
  });
  const { client_id } = (await reg.json()) as { client_id: string };
  const query = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: 'http://127.0.0.1:43123/callback',
    code_challenge: 'a'.repeat(43),
    code_challenge_method: 'S256',
    resource: `${TEST_ORIGIN}/api/runner`,
  });
  const page = new URL((await app.request(`${TEST_ORIGIN}${OAUTH_PATH.authorize}?${query}`)).headers.get('location') ?? '', TEST_ORIGIN);
  const id = page.searchParams.get(RUNNER_PAGE_PARAM.request) ?? '';
  assert.ok(id);
  const written: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: never[]) => {
    written.push(String(chunk));
    return write(chunk, ...rest);
  }) as typeof process.stdout.write;
  try {
    assert.equal((await app.request(`${TEST_ORIGIN}${OAUTH_PATH.request.replace(':id', id)}`)).status, 200);
    await app.request(`${TEST_ORIGIN}${AGENT_RUNNER_WELL_KNOWN_PATH}`);
  } finally {
    process.stdout.write = write;
  }
  assert.ok(written.some((line) => line.includes(AGENT_RUNNER_WELL_KNOWN_PATH)), 'el access log está activo');
  assert.ok(written.some((line) => line.includes(OAUTH_PATH.request.replace(':id', ''))), 'la ruta se loguea, tapada por core-api');
  assert.ok(!written.some((line) => line.includes(id)));
});
