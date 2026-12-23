// trinquete del escaparate: recorre las rutas montadas y una sesión de demostración recibe 403 demo_readonly en cada
// escritura (salvo salir de ella) y en cada lectura vedada. toda lectura nueva falla aquí hasta clasificarla; una
// escritura nueva queda vedada sola. las entradas que ya no son rutas también fallan
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { DEMO_PATHS } from '@jevi/contracts';
import app from '../app.js';
import { createUser, markShowcaseUser } from '../queries/users.js';
import { hevyTestEnv } from '../testing/hevy-env.js';
import { demoDenied } from './guards.js';
import { API_ERRORS, DEMO_ALLOWED_WRITES, DEMO_SAFE_METHODS, DEMO_SUB, HTTP_STATUS, SESSION_COOKIE } from '../constants.js';

const { cleanup } = hevyTestEnv('jevi-demo-ratchet-');
after(cleanup);

const MIDDLEWARE_METHOD = 'ALL';
const PARAM_RE = /:[^/]+/g;
const PARAM_VALUE = '1';
const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' };

// sin el middleware de la demo delante, con su motivo
const EXEMPT: Readonly<Record<string, string>> = {
  'POST /api/_rum': '@platform/core-api lo monta antes que cualquier middleware de la app; reenvía la telemetría del navegador, sin datos de cuenta',
};

// lo que lee una demostración: lo sembrado, su estado, las sondas y entrar con una cuenta propia
const DEMO_READS = new Set([
  'GET /api/auth/oidc/login',
  'GET /api/auth/oidc/callback',
  'GET /api/demo',
  'GET /api/hevy',
  'GET /api/hevy/workouts',
  'GET /api/foods/search',
  'GET /api/foods/item',
  'GET /api/foods/mine',
  'GET /api/metrics/week',
  'GET /api/metrics/day',
  'GET /api/metrics/workout',
  'GET /api/metrics/exercises',
  'GET /api/metrics/exercise',
  'GET /api/metrics/profile',
  'GET /api/metrics/goal',
  'GET /api/weights',
  'GET /api/agent',
  'GET /api/agent/runs/:id/feed',
  'GET /api/meal-estimates',
  'GET /api/recipes',
  'GET /api/recipes/:id',
  'GET /api/saved-meals',
  'GET /api/weekly',
  'GET /api/workouts/evaluations',
  'GET /api/routines/proposals',
  'GET /api/days/:date',
  'GET /api/me',
  'GET /api/version',
  'GET /api/health',
]);

// lo que no: con efectos fuera (hevy, open food facts, runners, oauth, mcp), los textos y actos de consentimiento, el
// export y las sesiones (las de otros visitantes)
const DEMO_DENIED_READS = new Set([
  'GET /api/account/export',
  'GET /api/account/delete',
  'GET /api/auth/oidc/reauth',
  'GET /api/sessions',
  'GET /api/consents/text',
  'GET /api/foods/barcode',
  'GET /api/hevy/oauth/start',
  'GET /api/hevy/oauth/callback',
  'GET /api/runner/v0/runs/:id/attachments/:n',
  'GET /oauth/authorize',
  'GET /oauth/authorize/requests/:id',
  'GET /oauth/authorized',
  'GET /.well-known/oauth-authorization-server',
  'GET /.well-known/oauth-protected-resource/api/runner',
  'GET /.well-known/oauth-protected-resource/mcp',
  'GET /.well-known/agent-runner',
  'GET /mcp',
]);

const routes = [...new Set(app.routes.filter((route) => route.method !== MIDDLEWARE_METHOD).map((route) => `${route.method} ${route.path}`))];
const split = (route: string) => {
  const [method = '', path = ''] = route.split(' ');
  return { method, path, url: path.replace(PARAM_RE, PARAM_VALUE) };
};
const reads = routes.filter((route) => DEMO_SAFE_METHODS.has(split(route).method));
const writes = routes.filter((route) => !DEMO_SAFE_METHODS.has(split(route).method) && !(route in EXEMPT) && !DEMO_ALLOWED_WRITES.has(route));

async function demoCookie(): Promise<Record<string, string>> {
  process.env.DEMO_ENABLED = '1';
  markShowcaseUser(createUser({ sub: DEMO_SUB, email: null, name: DEMO_SUB }).id);
  const res = await app.request(DEMO_PATHS.session, { method: 'POST', headers: SAME_ORIGIN });
  assert.equal(res.status, HTTP_STATUS.noContent);
  return { cookie: (res.headers.get('set-cookie') ?? '').split(';')[0]!, ...SAME_ORIGIN };
}

test('cada lectura está clasificada y cada clasificación es una ruta', () => {
  assert.deepEqual(
    reads.filter((route) => !DEMO_READS.has(route) && !DEMO_DENIED_READS.has(route)),
    [],
    'lectura sin clasificar: añádela a DEMO_READS o a DEMO_DENIED_READS (y a DEMO_DENIED_* si es vedada)',
  );
  const mounted = new Set(routes);
  assert.deepEqual(
    [...DEMO_READS, ...DEMO_DENIED_READS, ...DEMO_ALLOWED_WRITES, ...Object.keys(EXEMPT)].filter((route) => !mounted.has(route)),
    [],
    'entrada obsoleta',
  );
  assert.deepEqual([...DEMO_READS].filter((route) => demoDenied(split(route).method, split(route).path)), [], 'una lectura permitida que el middleware veda');
});

test('una sesión de demostración recibe demo_readonly en cada escritura y cada lectura vedada', async () => {
  const headers = await demoCookie();
  assert.ok(headers.cookie?.startsWith(`${SESSION_COOKIE}=`));
  assert.ok(writes.length > 0);
  const denied = await Promise.all(
    [...writes, ...DEMO_DENIED_READS].map(async (route) => {
      const { method, url } = split(route);
      const res = await app.request(url, { method, headers });
      const body = res.status === HTTP_STATUS.forbidden ? ((await res.json()) as { error?: string }) : {};
      return body.error === API_ERRORS.demoReadonly ? null : `${route} → ${res.status}`;
    }),
  );
  assert.deepEqual(denied.filter(Boolean), []);
});
