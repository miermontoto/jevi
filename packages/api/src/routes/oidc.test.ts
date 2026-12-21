// login con mier id y el step-up de borrar la cuenta contra un mier id de juguete (testing/fake-mier-id.ts): el login
// guarda el auth_time del id_token verificado; borrar pide uno de hace DELETE_REAUTH_MAX_AGE_S o menos en la sesión (403
// reauth_required si no); el step-up, con la frescura que fija el servidor, solo renueva el auth_time de la sesión de su
// mismo titular y vuelve a una ruta fija; una cookie de state ausente o manipulada no renueva nada. el sub del
// escaparate no entra por mier id, y un id_token rechazado no deja sus claims en el log
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';
import { and, eq } from 'drizzle-orm';
import { ACCOUNT_ERRORS, REAUTH_PARAM, REAUTH_RETURN_PATH, REAUTH_START_PATH, type AccountDeleteStatus, type ReauthResult } from '@jevi/contracts';
import app from '../app.js';
import { closeDb, getDb } from '../db/connection.js';
import { auditLog, authSession } from '../db/schema.js';
import { createUser, findUserByOidcSub, markShowcaseUser } from '../queries/users.js';
import { createSession } from '../services/auth.js';
import { startFakeMierId, type FakeMierIdLogin } from '../testing/fake-mier-id.js';
import { testUser } from '../testing/hevy-env.js';
import { AUTH_TIME_SKEW_MS, DELETE_REAUTH_MAX_AGE_S, DEMO_SUB, MS_PER_S, OIDC_REAUTH_PROMPT, OIDC_STATE_COOKIE, SESSION_COOKIE } from '../constants.js';

const ORIGIN = 'https://jevi.test';
const CLIENT = { id: 'jevi', secret: 'jevi-secret' };
const dir = mkdtempSync(join(tmpdir(), 'jevi-oidc-'));
const mierId = await startFakeMierId(CLIENT.id);
delete process.env.OIDC_REDIRECT_URI;
Object.assign(process.env, {
  DATABASE_PATH: join(dir, 'jevi.db'),
  MEDIA_DIR: join(dir, 'media'),
  PUBLIC_BASE_URL: ORIGIN,
  OIDC_ISSUER: mierId.issuer,
  OIDC_CLIENT_ID: CLIENT.id,
  OIDC_CLIENT_SECRET: CLIENT.secret,
});
after(() => {
  mierId.close();
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const DAY_S = 24 * 60 * 60;
const STALE_MS = (DELETE_REAUTH_MAX_AGE_S + 1) * MS_PER_S;
const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const PHRASE = 'delete my account';
const LOGIN_FAILED = '/login?error=oidc';
const back = (result: ReauthResult) => `${REAUTH_RETURN_PATH}?${REAUTH_PARAM}=${result}`;
const nowS = () => Math.floor(Date.now() / MS_PER_S);

type Jar = Record<string, string>;
const cookies = (jar: Jar) => ({ cookie: Object.entries(jar).map(([name, value]) => `${name}=${value}`).join('; ') });
// el valor tal como lo manda set-cookie (codificado): el navegador lo devuelve igual
const setCookieOf = (res: Response, name: string): string | undefined =>
  res.headers
    .getSetCookie()
    .find((line) => line.startsWith(`${name}=`))
    ?.split(';')[0]!
    .slice(name.length + 1);
const editState = (state: string, patch: Record<string, unknown>) => encodeURIComponent(JSON.stringify({ ...JSON.parse(decodeURIComponent(state)), ...patch }));

const authTimeOf = (token: string): number | null =>
  getDb().select({ authTime: authSession.authTime }).from(authSession).where(eq(authSession.token, token)).get()?.authTime?.getTime() ?? null;
const setAuthTime = (token: string, ms: number | null) =>
  getDb().update(authSession).set({ authTime: ms === null ? null : new Date(ms) }).where(eq(authSession.token, token)).run();
const sessionsOf = (userId: number) =>
  getDb().select({ token: authSession.token }).from(authSession).where(eq(authSession.userId, userId)).all().map((row) => row.token);
const status = async (token: string) => (await (await app.request('/api/account/delete', { headers: cookies({ [SESSION_COOKIE]: token }) })).json()) as AccountDeleteStatus;
const deleteWith = (token: string) =>
  app.request('/api/account/delete', { method: 'POST', headers: { ...cookies({ [SESSION_COOKIE]: token }), ...WRITE }, body: JSON.stringify({ phrase: PHRASE }) });

// la ida: la url de mier id y la cookie de state que deja
async function start(path: string, jar: Jar = {}) {
  const res = await app.request(path, { headers: cookies(jar) });
  assert.equal(res.status, 302);
  return { url: res.headers.get('location') ?? '', state: setCookieOf(res, OIDC_STATE_COOKIE) ?? '' };
}

// el step-up entero de la sesión `token`: el login en mier id de `who` y la vuelta con la cookie (o lo que la manipule)
async function stepUp(token: string, who: FakeMierIdLogin, tamper = (state: string) => state) {
  const session = { [SESSION_COOKIE]: token };
  const { url, state } = await start(REAUTH_START_PATH, session);
  return app.request(mierId.login(url, who), { headers: cookies({ ...session, [OIDC_STATE_COOKIE]: tamper(state) }) });
}

test('el login guarda en la sesión el auth_time del id_token verificado: uno reciente deja borrar, uno viejo de sso no', async () => {
  const { url, state } = await start('/api/auth/oidc/login?returnTo=%2Ffood');
  const params = new URL(url).searchParams;
  assert.ok(url.startsWith(`${mierId.issuer}/authorize?`), url);
  assert.deepEqual([params.get('prompt'), params.get('max_age')], [null, null], 'el login de siempre no fuerza nada');
  const recent = nowS() - 120;
  const res = await app.request(mierId.login(url, { sub: 'login-sub', authTime: recent }), { headers: cookies({ [OIDC_STATE_COOKIE]: state }) });
  assert.deepEqual([res.status, res.headers.get('location')], [302, '/food']);
  const token = setCookieOf(res, SESSION_COOKIE) ?? '';
  assert.equal(authTimeOf(token), recent * MS_PER_S);
  assert.deepEqual(await status(token), { reauthRequired: false }, 'un login de hace 2 min no pide el step-up');

  // con sso, mier id no vuelve a pedir la contraseña y el auth_time es el de entonces
  for (const authTime of [nowS() - DAY_S, undefined]) {
    const sso = await start('/api/auth/oidc/login');
    const again = await app.request(mierId.login(sso.url, { sub: 'login-sub', authTime }), { headers: cookies({ [OIDC_STATE_COOKIE]: sso.state }) });
    const renewed = setCookieOf(again, SESSION_COOKIE) ?? '';
    assert.equal(authTimeOf(renewed), authTime === undefined ? null : authTime * MS_PER_S);
    assert.deepEqual(await status(renewed), { reauthRequired: true }, String(authTime));
  }
});

test('sin un login reciente en mier id en esta sesión, borrar la cuenta es 403 reauth_required y no borra nada', async () => {
  const { userId, token } = testUser('stale');
  // otra sesión suya recién re-autenticada no cuenta para esta
  setAuthTime(createSession(userId).token, Date.now());
  for (const authTime of [Date.now() - STALE_MS, null, Date.now() + AUTH_TIME_SKEW_MS + DAY_S * MS_PER_S]) {
    setAuthTime(token, authTime);
    assert.deepEqual(await status(token), { reauthRequired: true }, String(authTime));
    const res = await deleteWith(token);
    assert.deepEqual([res.status, await res.json()], [403, { error: ACCOUNT_ERRORS.reauthRequired }], String(authTime));
  }
  assert.ok(findUserByOidcSub('stale'), 'la cuenta sigue');
});

test('el step-up pide a mier id un login nuevo y, si es del mismo titular, solo renueva el auth_time de su sesión: borrar procede', async () => {
  const { userId, token } = testUser('step-up');
  setAuthTime(token, Date.now() - STALE_MS);
  const { url, state } = await start(REAUTH_START_PATH, { [SESSION_COOKIE]: token });
  const params = new URL(url).searchParams;
  assert.deepEqual([params.get('prompt'), params.get('max_age')], [OIDC_REAUTH_PROMPT, String(DELETE_REAUTH_MAX_AGE_S)]);
  assert.equal(JSON.parse(decodeURIComponent(state)).ra, true, 'la cookie marca el step-up');

  const fresh = nowS() - 5;
  const res = await app.request(mierId.login(url, { sub: 'step-up', authTime: fresh }), { headers: cookies({ [SESSION_COOKIE]: token, [OIDC_STATE_COOKIE]: state }) });
  assert.deepEqual([res.status, res.headers.get('location')], [302, back('done')]);
  assert.equal(setCookieOf(res, SESSION_COOKIE), undefined, 'ni se cambia ni se crea sesión');
  assert.deepEqual(sessionsOf(userId), [token]);
  assert.equal(authTimeOf(token), fresh * MS_PER_S);
  assert.equal(getDb().select().from(auditLog).where(and(eq(auditLog.userId, userId), eq(auditLog.action, 'reauth'))).all().length, 1);

  assert.deepEqual(await status(token), { reauthRequired: false });
  assert.equal((await deleteWith(token)).status, 204);
  assert.equal(findUserByOidcSub('step-up'), null);
});

test('un step-up con otra cuenta de mier id se rechaza: no cambia ni crea sesiones ni titulares', async () => {
  const victim = testUser('victim');
  const other = testUser('other');
  const stale = Date.now() - STALE_MS;
  setAuthTime(victim.token, stale);
  for (const sub of ['intruder', 'other']) {
    const res = await stepUp(victim.token, { sub, authTime: nowS() });
    assert.deepEqual([res.status, res.headers.get('location')], [302, back('failed')], sub);
    assert.equal(setCookieOf(res, SESSION_COOKIE), undefined, sub);
  }
  assert.equal(findUserByOidcSub('intruder'), null, 'sin alta');
  assert.deepEqual([sessionsOf(victim.userId), sessionsOf(other.userId)], [[victim.token], [other.token]]);
  assert.equal(authTimeOf(victim.token), stale);
  assert.equal((await deleteWith(victim.token)).status, 403);
});

test('un step-up cuyo id_token trae un auth_time viejo (o ninguno) se rechaza: la frescura la exige el servidor', async () => {
  const { token } = testUser('old-login');
  const stale = Date.now() - STALE_MS;
  setAuthTime(token, stale);
  for (const authTime of [nowS() - 2 * DELETE_REAUTH_MAX_AGE_S, undefined]) {
    const res = await stepUp(token, { sub: 'old-login', authTime });
    assert.equal(res.headers.get('location'), back('failed'), String(authTime));
    assert.equal(authTimeOf(token), stale);
  }
});

test('sin la cookie de state, o manipulada, la vuelta no renueva nada; sin ra es el login de siempre con su auth_time', async () => {
  const { userId, token } = testUser('tampered');
  const stale = Date.now() - STALE_MS;
  setAuthTime(token, stale);
  const who = { sub: 'tampered', authTime: nowS() };
  const session = { [SESSION_COOKIE]: token };

  const { url } = await start(REAUTH_START_PATH, session);
  assert.equal((await app.request(mierId.login(url, who), { headers: cookies(session) })).headers.get('location'), LOGIN_FAILED, 'sin cookie');
  for (const bad of ['no-json', encodeURIComponent(JSON.stringify({ ra: true }))]) {
    const res = await stepUp(token, who, () => bad);
    assert.equal(res.headers.get('location'), LOGIN_FAILED, bad);
  }
  const noNonce = await stepUp(token, who, (state) => editState(state, { n: '' }));
  assert.equal(noNonce.headers.get('location'), LOGIN_FAILED, 'sin nonce no hay comprobación: no vale');
  for (const patch of [{ s: 'otro-state' }, { v: 'otro-verifier' }, { n: 'otro-nonce' }]) {
    const res = await stepUp(token, who, (state) => editState(state, patch));
    assert.equal(res.headers.get('location'), back('failed'), JSON.stringify(patch));
  }
  const otherState = await start(REAUTH_START_PATH, session);
  const swapped = await app.request(mierId.login(url, who), { headers: cookies({ ...session, [OIDC_STATE_COOKIE]: otherState.state }) });
  assert.equal(swapped.headers.get('location'), back('failed'), 'el state de la url no es el de la cookie');
  assert.deepEqual([authTimeOf(token), sessionsOf(userId)], [stale, [token]]);

  // quitar ra (y que mier id emita en silencio con el login de ayer) deja el login de siempre: su sesión nueva lleva ese
  // auth_time y borrar sigue pidiendo el step-up
  const stripped = await stepUp(token, { sub: 'tampered', authTime: nowS() - DAY_S }, (state) => editState(state, { ra: undefined }));
  const renewed = setCookieOf(stripped, SESSION_COOKIE) ?? '';
  assert.deepEqual(sessionsOf(userId), [renewed]);
  assert.equal((await deleteWith(renewed)).status, 403);
});

test('el step-up pide sesión, y una de solo lectura no lo arranca', async () => {
  const anonymous = await app.request(REAUTH_START_PATH);
  assert.deepEqual([anonymous.status, anonymous.headers.get('location')], [302, `/login?next=${encodeURIComponent(REAUTH_RETURN_PATH)}`]);
  const showcase = testUser('showcase');
  getDb().update(authSession).set({ readonly: true }).where(eq(authSession.token, showcase.token)).run();
  const res = await app.request(REAUTH_START_PATH, { headers: cookies({ [SESSION_COOKIE]: showcase.token }) });
  assert.equal(res.headers.get('location'), back('failed'));
  assert.equal(setCookieOf(res, OIDC_STATE_COOKIE), undefined);
});

test('un login de mier id con el sub del escaparate no entra en su cuenta ni la crea', async () => {
  for (const seeded of [false, true]) {
    if (seeded) markShowcaseUser(createUser({ sub: DEMO_SUB, email: null, name: DEMO_SUB }).id);
    const { url, state } = await start('/api/auth/oidc/login');
    const res = await app.request(mierId.login(url, { sub: DEMO_SUB, authTime: nowS() }), { headers: cookies({ [OIDC_STATE_COOKIE]: state }) });
    assert.deepEqual([res.headers.get('location'), setCookieOf(res, SESSION_COOKIE)], [LOGIN_FAILED, undefined], `sembrada: ${seeded}`);
    const demo = findUserByOidcSub(DEMO_SUB);
    assert.deepEqual(demo ? sessionsOf(demo.id) : null, seeded ? [] : null);
  }
});

test('un id_token rechazado no deja en el log el correo que trae', async () => {
  const email = 'claims-in-log@example.com';
  const { url, state } = await start('/api/auth/oidc/login');
  const written: string[] = [];
  const stderr = mock.method(process.stderr, 'write', (chunk: string | Uint8Array) => written.push(String(chunk)) > 0);
  try {
    const res = await app.request(mierId.login(url, { sub: 'expired-token', email, expired: true }), { headers: cookies({ [OIDC_STATE_COOKIE]: state }) });
    assert.equal(res.headers.get('location'), LOGIN_FAILED);
  } finally {
    stderr.mock.restore();
  }
  assert.ok(written.some((line) => line.includes('callback fallido')), 'el fallo se registra');
  assert.ok(!written.some((line) => line.includes(email)), 'los claims del id_token llegan al log');
});
