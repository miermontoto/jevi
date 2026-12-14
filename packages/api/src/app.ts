// composición de la api de jevi sobre el hono base de @platform/core-api. privada: todo /api pasa por el gate de
// sesión salvo lo pre-auth (sondas, login, máquinas con su propia auth); los runners (oauth-as, el cable v0, su
// discovery y /mcp) traen su propia auth; la spa es pública y se monta la última
import { bodyLimit } from 'hono/body-limit';
import { getCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { createPlatformApp, DEFAULT_QUIET_PATHS, mountSpa, sessionGate } from '@platform/core-api';
import { OAUTH_PATH } from '@platform/oauth-as';
import { RUNNER_HOST_MOUNT } from '@platform/runner-host';
import account from './routes/account.js';
import agent from './routes/agent.js';
import auth from './routes/auth.js';
import foods from './routes/foods.js';
import hevy from './routes/hevy.js';
import mealEstimates from './routes/meal-estimates.js';
import meals from './routes/meals.js';
import recipes from './routes/recipes.js';
import runner from './routes/runner.js';
import savedMeals from './routes/saved-meals.js';
import weights from './routes/weights.js';
import metrics from './routes/metrics.js';
import { setSessionCookie } from './routes/cookies.js';
import { isPreAuth, isWrite, rejectDuplicateSessionCookie, requireSameOriginWrites } from './routes/guards.js';
import { installAgentHost } from './services/agent/host.js';
import { runnerHost } from './services/agent/runner.js';
import { validateSession, type Session } from './services/auth.js';
import { WindowLimiter } from './rate-limit.js';
import { API_ERRORS, CLIENT_IP_HEADER, HEVY_WEBHOOK_PATH, HTTP_STATUS, MEAL_PHOTO, RUNNER_OAUTH, SESSION_COOKIE, VERSION } from './constants.js';
import type { AppEnv } from './app-env.js';

// el detalle de un consent pendiente lleva su id en el path y core-api solo tapa los parámetros con nombre de secreto:
// esa ruta va sin span ni access log
const CONSENT_REQUEST_PREFIX = OAUTH_PATH.request.slice(0, OAUTH_PATH.request.indexOf(':'));
// los rechazos de delante de oauth-as, con sus códigos (rfc 6749)
const OAUTH_REFUSAL = { tooLarge: 'invalid_request', busy: 'temporarily_unavailable' } as const;
const tokenLimiter = new WindowLimiter(RUNNER_OAUTH.tokenLimit.max, RUNNER_OAUTH.tokenLimit.windowMs);

// errores y trazas del cliente con el titular de la cookie de sesión
const app = createPlatformApp<AppEnv>({
  quietPaths: new RegExp(`${DEFAULT_QUIET_PATHS.source}|^${CONSENT_REQUEST_PREFIX}`),
  clientTelemetry: {
    identify: (c) => {
      const token = getCookie(c, SESSION_COOKIE);
      return token ? validateSession(token)?.userId : undefined;
    },
  },
  // cada uno con su tope: el webhook (HEVY_WEBHOOK_MAX_BYTES), el cable v0 (tras su bearer) y la foto (tras la sesión)
  bodyLimit: { exempt: [HEVY_WEBHOOK_PATH, `${RUNNER_HOST_MOUNT}/*`, MEAL_PHOTO.path] },
});

// el host de verdad; index.ts lo cambia por el falso con AGENT_FAKE_HOST (desarrollo)
installAgentHost(runnerHost);

// el csp va en el html (kit.csp); aquí lo que un meta no puede: frame-ancestors vía x-frame-options, hsts, nosniff…
app.use('*', secureHeaders({ xFrameOptions: 'DENY' }));
app.use('/api/*', rejectDuplicateSessionCookie, requireSameOriginWrites);
// oauth-as va en la raíz, sin sesión: su tope de cuerpo (el de /api no lo cubre) y el del token por ip
app.use('/oauth/*', bodyLimit({ maxSize: RUNNER_OAUTH.bodyBytes, onError: (c) => c.json({ error: OAUTH_REFUSAL.tooLarge }, HTTP_STATUS.payloadTooLarge) }));
app.post(OAUTH_PATH.token, async (c, next) => {
  if (!tokenLimiter.take(c.req.header(CLIENT_IP_HEADER) ?? '')) return c.json({ error: OAUTH_REFUSAL.busy }, HTTP_STATUS.tooManyRequests);
  await next();
});
app.use(
  '/api/*',
  sessionGate<AppEnv, Session>({
    cookieName: SESSION_COOKIE,
    validate: validateSession,
    isPreAuth,
    hydrate: async (c, session, next) => {
      if (session.readonly && isWrite(c.req.method)) return c.json({ error: API_ERRORS.readonly }, HTTP_STATUS.forbidden);
      c.set('user', session.user);
      c.set('readonly', session.readonly);
      // re-emite la cookie con la caducidad sliding
      setSessionCookie(c, session.token, session.expiresAt);
      return next();
    },
  }),
);

app.route('/', runner);
app.route('/api/auth', auth);
app.route('/api/hevy', hevy);
app.route('/api/foods', foods);
app.route('/api/metrics', metrics);
app.route('/api/weights', weights);
app.route('/api/agent', agent);
app.route('/api/meal-estimates', mealEstimates);
app.route('/api/recipes', recipes);
app.route('/api/saved-meals', savedMeals);
app.route('/api', meals);
app.route('/api', account);

app.get('/api/version', (c) => c.json({ version: VERSION }));
app.get('/api/health', (c) => c.json({ status: 'ok', version: VERSION }));

// spa estática del build de sveltekit con fallback a 200.html
mountSpa(app);

export default app;
