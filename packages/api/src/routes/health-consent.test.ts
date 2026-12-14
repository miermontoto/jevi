// comida y peso bajo el consentimiento de salud, como hevy: sin él, 403 { error: 'consent' } en cada ruta (la tabla
// sale de los routers: una ruta nueva entra sola) sin tocar las de cuenta
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { CONSENT_ERROR } from '@jevi/contracts';
import type { Hono } from 'hono';
import app from '../app.js';
import { testUser } from '../testing/hevy-env.js';
import { nutritionTestEnv } from '../testing/nutrition-env.js';
import { SESSION_COOKIE } from '../constants.js';
import foods from './foods.js';
import meals from './meals.js';
import weights from './weights.js';
import type { AppEnv } from '../app-env.js';

const { cleanup } = nutritionTestEnv('jevi-health-consent-');
after(cleanup);

const DAY = '2026-12-10';
const MIDDLEWARE = 'ALL';
const PARAMS: Readonly<Record<string, string>> = { ':date': DAY, ':id': '1' };
// los routers de salud con su montaje en app.ts
const HEALTH_ROUTERS: readonly [string, Hono<AppEnv>][] = [
  ['/api/foods', foods],
  ['/api', meals],
  ['/api/weights', weights],
];

const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const get = (token: string, path: string) => app.request(path, { headers: cookie(token) });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });

const gatedRoutes = HEALTH_ROUTERS.flatMap(([base, router]) =>
  router.routes
    .filter((route) => route.method !== MIDDLEWARE)
    .map((route) => ({ method: route.method, path: route.path === '/' ? base : `${base}${route.path.replace(/:\w+/g, (param) => PARAMS[param] ?? param)}` })),
);

test('sin consentimiento, cada ruta de comida y peso responde 403 consent; las de cuenta siguen abiertas', async () => {
  const { token } = testUser('no-consent', { consent: false });
  assert.ok(gatedRoutes.some((route) => route.method === 'GET' && route.path === '/api/foods/search'), 'la tabla sale de los routers');
  for (const { method, path } of gatedRoutes) {
    const res = await send(token, method, path, method === 'GET' || method === 'DELETE' ? undefined : {});
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.deepEqual(await res.json(), { error: CONSENT_ERROR }, `${method} ${path}`);
  }
  assert.equal((await get(token, '/api/me')).status, 200);
  assert.equal((await get(token, '/api/hevy')).status, 200);
});
