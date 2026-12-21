// el escaparate: POST /api/demo/session solo con DEMO_ENABLED=1 y la cuenta sembrada, del mismo origen, con tope por
// cliente; da la cookie de sesión de siempre, de solo lectura, que dura DEMO_SESSION_TTL_MS sin deslizarse y lee lo
// sembrado; salir de ella es lo único que escribe. una cuenta con su sub que no sembró seed-demo ni se abre ni se
// borra, apagar DEMO_ENABLED corta las sesiones abiertas y una caducando tiene vedado lo mismo hasta su último ms
import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { addDays, DEMO_PATHS, weekStartOf, type DemoStatusResponse, type MeResponse, type WeekBundle } from '@jevi/contracts';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import { auditLog, authSession, users } from '../db/schema.js';
import { createUser } from '../queries/users.js';
import { deleteAccount } from '../services/account.js';
import { createSession } from '../services/auth.js';
import { demoPlan, seedDemo } from '../services/demo.js';
import { hevyTestEnv } from '../testing/hevy-env.js';
import { API_ERRORS, DEMO_SESSION_LIMIT, DEMO_SESSION_TTL_MS, DEMO_SUB, HTTP_STATUS, REAL_IP_HEADER, SESSION_COOKIE } from '../constants.js';

const { cleanup } = hevyTestEnv('jevi-demo-');
after(cleanup);

const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' };
const COOKIE_RE = new RegExp(`${SESSION_COOKIE}=([0-9a-f]+)`);
const EXPIRES_RE = /Expires=([^;]+)/;
const CLOCK_SLACK_MS = 60_000;
const IPS = { first: '203.0.113.7', second: '198.51.100.9', v6: '2001:db8:1:2::10', v6Sibling: '2001:db8:1:2:ffff::1', fresh: '192.0.2.44', squatter: '192.0.2.45', later: '192.0.2.46' } as const;

const enable = (on: boolean) => {
  if (on) process.env.DEMO_ENABLED = '1';
  else delete process.env.DEMO_ENABLED;
};
const open = (ip: string, headers: Record<string, string> = SAME_ORIGIN) => app.request(DEMO_PATHS.session, { method: 'POST', headers: { ...headers, [REAL_IP_HEADER]: ip } });
const tokenOf = (res: Response) => COOKIE_RE.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? null;
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;
const available = async () => ((await (await app.request(DEMO_PATHS.status)).json()) as DemoStatusResponse).available;

test('sin DEMO_ENABLED o sin la cuenta sembrada no hay demo', async () => {
  enable(false);
  assert.equal(await available(), false);
  assert.equal((await open(IPS.fresh)).status, HTTP_STATUS.notFound);
  enable(true);
  assert.equal(await available(), false);
  assert.equal((await open(IPS.fresh)).status, HTTP_STATUS.notFound);
});

test('una cuenta con el sub del escaparate que no sembró seed-demo ni abre demostraciones ni se borra al sembrar', async () => {
  enable(true);
  const squatter = createUser({ sub: DEMO_SUB, email: 'not-a-demo@example.com', name: 'not a demo' });
  assert.equal(await available(), false);
  assert.equal((await open(IPS.squatter)).status, HTTP_STATUS.notFound);
  await assert.rejects(seedDemo(demoPlan(8, 'es', Date.now()), Date.now()));
  assert.equal(getDb().select().from(users).where(eq(users.id, squatter.id)).get()?.email, 'not-a-demo@example.com');
  await deleteAccount(squatter.id);
});

test('la sesión de demostración: la cookie del login, solo lectura, sin deslizarse y con lo sembrado', async () => {
  enable(true);
  const now = Date.now();
  const plan = demoPlan(8, 'es', now);
  await seedDemo(plan, now);
  assert.equal(await available(), true);

  assert.equal((await open(IPS.fresh, {})).status, HTTP_STATUS.forbidden, 'solo desde la propia app');
  const res = await open(IPS.fresh);
  assert.equal(res.status, HTTP_STATUS.noContent);
  const setCookie = res.headers.get('set-cookie') ?? '';
  ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax'].forEach((part) => assert.ok(setCookie.includes(part), part));
  assert.ok(!/domain=/i.test(setCookie));
  const expires = Date.parse(EXPIRES_RE.exec(setCookie)?.[1] ?? '');
  assert.ok(Math.abs(expires - (now + DEMO_SESSION_TTL_MS)) < CLOCK_SLACK_MS, 'caduca a los 30 min');
  const token = tokenOf(res)!;

  const me = (await (await app.request('/api/me', { headers: cookie(token) })).json()) as MeResponse;
  assert.deepEqual([me.demo, me.readonly, me.termsStatus, me.user.showcase], [true, true, 'accepted', true]);
  const week = await app.request(`/api/metrics/week?week=${addDays(weekStartOf(plan.end), -7)}`, { headers: cookie(token) });
  assert.equal(week.status, HTTP_STATUS.ok);
  const bundle = (await week.json()) as WeekBundle;
  assert.equal(bundle.fields.tdee?.value.status, 'ok');
  assert.ok((bundle.fields.training?.value.workouts ?? 0) > 0);
  for (const path of [`/api/days/${plan.end}`, '/api/weights', '/api/hevy/workouts', '/api/weekly', '/api/agent']) {
    assert.equal((await app.request(path, { headers: cookie(token) })).status, HTTP_STATUS.ok, path);
  }

  const ping = await app.request('/api/agent/ping', { method: 'POST', headers: { ...cookie(token), ...SAME_ORIGIN } });
  assert.deepEqual([ping.status, await errorOf(ping)], [HTTP_STATUS.forbidden, API_ERRORS.demoReadonly]);

  // la caducidad no se desliza: pasada la mitad del ttl sigue donde estaba
  const halfway = new Date(now + DEMO_SESSION_TTL_MS / 4);
  getDb().update(authSession).set({ expiresAt: halfway }).where(eq(authSession.token, token)).run();
  await app.request('/api/me', { headers: cookie(token) });
  assert.equal(getDb().select().from(authSession).where(eq(authSession.token, token)).get()?.expiresAt.getTime(), halfway.getTime());

  getDb().update(authSession).set({ expiresAt: new Date(now - 1) }).where(eq(authSession.token, token)).run();
  assert.equal((await app.request('/api/me', { headers: cookie(token) })).status, HTTP_STATUS.unauthorized);
});

test('una sesión de la cuenta del escaparate, venga de donde venga, es de demostración y no pasa de su ttl', async () => {
  const demoUser = getDb().select().from(users).where(eq(users.oidcSub, DEMO_SUB)).get()!;
  const { token } = createSession(demoUser.id);
  const me = (await (await app.request('/api/me', { headers: cookie(token) })).json()) as MeResponse;
  assert.deepEqual([me.demo, me.readonly], [true, true]);
  const write = await app.request('/api/weights/2026-12-01', { method: 'PUT', headers: { ...cookie(token), ...SAME_ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ kg: 80 }) });
  assert.deepEqual([write.status, await errorOf(write)], [HTTP_STATUS.forbidden, API_ERRORS.demoReadonly]);
  getDb()
    .update(authSession)
    .set({ createdAt: new Date(Date.now() - DEMO_SESSION_TTL_MS - 1) })
    .where(eq(authSession.token, token))
    .run();
  assert.equal((await app.request('/api/me', { headers: cookie(token) })).status, HTTP_STATUS.unauthorized);
});

test('apagar DEMO_ENABLED corta también las sesiones ya abiertas', async () => {
  enable(true);
  const token = tokenOf(await open(IPS.later))!;
  enable(false);
  assert.equal((await app.request('/api/me', { headers: cookie(token) })).status, HTTP_STATUS.unauthorized);
  enable(true);
  assert.equal((await app.request('/api/me', { headers: cookie(token) })).status, HTTP_STATUS.ok);
});

test('en su último ms una sesión de demostración tiene vedado lo mismo', async () => {
  enable(true);
  const token = tokenOf(await open(IPS.later))!;
  const expiresAt = getDb().select().from(authSession).where(eq(authSession.token, token)).get()!.expiresAt.getTime();
  const clock = mock.method(Date, 'now', () => expiresAt);
  try {
    const res = await app.request('/api/sessions', { headers: cookie(token) });
    assert.deepEqual([res.status, await errorOf(res)], [HTTP_STATUS.forbidden, API_ERRORS.demoReadonly]);
  } finally {
    clock.mock.restore();
  }
});

test('salir de la demo borra su sesión sin apunte en el audit', async () => {
  enable(true);
  const token = tokenOf(await open(IPS.second))!;
  const res = await app.request('/api/auth/logout', { method: 'POST', headers: { ...cookie(token), ...SAME_ORIGIN } });
  assert.equal(res.status, HTTP_STATUS.noContent);
  assert.equal(getDb().select().from(authSession).where(eq(authSession.token, token)).get(), undefined);
  const demoUser = getDb().select().from(users).where(eq(users.oidcSub, DEMO_SUB)).get()!;
  assert.equal(getDb().select().from(auditLog).where(eq(auditLog.userId, demoUser.id)).all().length, 0);
});

test('cada cliente (su ip o su /64) abre unas pocas por ventana', async () => {
  enable(true);
  for (const ip of [IPS.first, IPS.v6]) {
    const spent = await Promise.all(Array.from({ length: DEMO_SESSION_LIMIT.client.max }, () => open(ip)));
    assert.ok(spent.every((res) => res.status === HTTP_STATUS.noContent));
  }
  const limited = await open(IPS.first);
  assert.deepEqual([limited.status, await errorOf(limited)], [HTTP_STATUS.tooManyRequests, API_ERRORS.rateLimited]);
  assert.equal((await open(IPS.v6Sibling)).status, HTTP_STATUS.tooManyRequests, 'el mismo /64');
  assert.equal((await open(IPS.second)).status, HTTP_STATUS.noContent, 'otro cliente sigue');
});
