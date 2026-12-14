// la api entera contra una db temporal: el gate, las defensas del borde y la cookie __Host- de sesión
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';
import app from './app.js';
import { config } from './config.js';
import { closeDb, getDb } from './db/connection.js';
import { authSession } from './db/schema.js';
import { createSession, findOrCreateUserByOidc } from './services/auth.js';
import { API_ERRORS, SESSION_COOKIE } from './constants.js';

// los imports no abren la db ni leen el entorno: basta con fijarlo antes de la primera petición
const dir = mkdtempSync(join(tmpdir(), 'jevi-api-'));
process.env.DATABASE_PATH = join(dir, 'jevi.db');
['OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_REDIRECT_URI', 'PUBLIC_BASE_URL'].forEach((name) => delete process.env[name]);

after(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' };
const cookieOf = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const login = (sub: string) => createSession(findOrCreateUserByOidc({ sub, email: null, name: sub }).id).token;

test('las sondas y el login son pre-auth; el resto de /api pide sesión', async () => {
  assert.equal((await app.request('/api/health')).status, 200);
  assert.equal((await app.request('/api/version')).status, 200);
  assert.equal((await app.request('/api/me')).status, 401);
  assert.equal((await app.request('/api/sessions')).status, 401);
});

test('sin oidc configurado el login vuelve a /login con el motivo', async () => {
  const res = await app.request('/api/auth/oidc/login');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/login?error=unconfigured');
});

test('con sesión, /api/me devuelve al titular y re-emite la cookie __Host-', async () => {
  const token = login('me-sub');
  const res = await app.request('/api/me', { headers: cookieOf(token) });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { user: { name: string }; readonly: boolean };
  assert.equal(body.user.name, 'me-sub');
  assert.equal(body.readonly, false);
  const setCookie = res.headers.get('set-cookie') ?? '';
  ['__Host-jevi_session=', 'Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax'].forEach((part) => assert.ok(setCookie.includes(part), part));
  assert.ok(!/domain=/i.test(setCookie));
});

test('dos cookies de sesión en la misma petición se rechazan', async () => {
  const token = login('dup-sub');
  const res = await app.request('/api/me', { headers: { cookie: `${SESSION_COOKIE}=${token}; ${SESSION_COOKIE}=planted` } });
  assert.equal(res.status, 400);
  assert.equal(((await res.json()) as { error: string }).error, API_ERRORS.duplicateSession);
});

test('las escrituras exigen Sec-Fetch-Site: same-origin, salvo las de máquinas', async () => {
  const token = login('write-sub');
  const patch = (headers: Record<string, string>) =>
    app.request('/api/me', { method: 'PATCH', headers: { ...cookieOf(token), 'content-type': 'application/json', ...headers }, body: JSON.stringify({ locale: 'es' }) });
  assert.equal((await patch({})).status, 403);
  assert.equal((await patch({ 'sec-fetch-site': 'same-site' })).status, 403);
  const ok = await patch(SAME_ORIGIN);
  assert.equal(ok.status, 200);
  assert.equal(((await ok.json()) as { user: { locale: string } }).user.locale, 'es');
  assert.notEqual((await app.request('/api/hevy/webhook', { method: 'POST' })).status, 403);
});

test('preferencias inválidas o vacías son un 400', async () => {
  const token = login('prefs-sub');
  const patch = (body: unknown) =>
    app.request('/api/me', { method: 'PATCH', headers: { ...cookieOf(token), ...SAME_ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await patch({})).status, 400);
  assert.equal((await patch({ timezone: 'Mars/Olympus' })).status, 400);
  assert.equal((await patch({ showcase: true })).status, 400);
  assert.equal((await patch({ timezone: 'Europe/Madrid' })).status, 200);
});

test('una sesión readonly lee pero no escribe', async () => {
  const token = login('showcase-sub');
  getDb().update(authSession).set({ readonly: true }).where(eq(authSession.token, token)).run();
  const me = await app.request('/api/me', { headers: cookieOf(token) });
  assert.equal(((await me.json()) as { readonly: boolean }).readonly, true);
  const res = await app.request('/api/me', {
    method: 'PATCH',
    headers: { ...cookieOf(token), ...SAME_ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ locale: 'en' }),
  });
  assert.equal(res.status, 403);
  assert.equal(((await res.json()) as { error: string }).error, API_ERRORS.readonly);
});

test('cada titular ve solo sus sesiones, y el logout cierra la actual', async () => {
  const token = login('sessions-sub');
  login('other-sub');
  const list = await app.request('/api/sessions', { headers: cookieOf(token) });
  const { sessions } = (await list.json()) as { sessions: { current: boolean }[] };
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0]!.current, true);
  const out = await app.request('/api/auth/logout', { method: 'POST', headers: { ...cookieOf(token), ...SAME_ORIGIN } });
  assert.equal(out.status, 204);
  assert.equal((await app.request('/api/me', { headers: cookieOf(token) })).status, 401);
});

test('AGENT_FAKE_HOST solo con NODE_ENV development o test: en otro entorno lanza al leerlo (index.ts lo lee al arrancar)', () => {
  const saved = { flag: process.env.AGENT_FAKE_HOST, env: process.env.NODE_ENV };
  try {
    process.env.AGENT_FAKE_HOST = '1';
    for (const env of ['development', 'test']) {
      process.env.NODE_ENV = env;
      assert.equal(config.agentFakeHost, true, env);
    }
    for (const env of ['production', 'staging', '']) {
      process.env.NODE_ENV = env;
      assert.throws(() => config.agentFakeHost, /AGENT_FAKE_HOST=1 solo vale/, env || 'sin NODE_ENV');
    }
    delete process.env.AGENT_FAKE_HOST;
    assert.equal(config.agentFakeHost, false);
  } finally {
    Object.entries({ AGENT_FAKE_HOST: saved.flag, NODE_ENV: saved.env }).forEach(([name, value]) => (value === undefined ? delete process.env[name] : (process.env[name] = value)));
  }
});

test('producción sin PUBLIC_BASE_URL no arranca: leerlo lanza (index.ts lo lee al arrancar), y fuera de producción es opcional', () => {
  const saved = { PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL, NODE_ENV: process.env.NODE_ENV };
  try {
    delete process.env.PUBLIC_BASE_URL;
    process.env.NODE_ENV = 'production';
    assert.throws(() => config.publicOrigin, /PUBLIC_BASE_URL es obligatorio/);
    process.env.PUBLIC_BASE_URL = 'https://jevi.example/';
    assert.equal(config.publicOrigin, 'https://jevi.example');
    delete process.env.PUBLIC_BASE_URL;
    process.env.NODE_ENV = 'development';
    assert.equal(config.publicOrigin, null);
  } finally {
    Object.entries(saved).forEach(([name, value]) => (value === undefined ? delete process.env[name] : (process.env[name] = value)));
  }
});
