// composición de la api de jevi sobre el hono base de @platform/core-api. privada: todo /api pasa por el gate de
// sesión salvo lo pre-auth (sondas, login, el escaparate, máquinas con su propia auth); los runners (oauth-as, el cable
// v0, su discovery y /mcp) traen su propia auth; la spa es pública y se monta la última. una sesión del escaparate solo
// lee, en todas partes: demoReadonly va delante de todas las rutas
import { getCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { createPlatformApp, mountSpa, sessionGate } from '@platform/core-api';
import { RUNNER_HOST_MOUNT } from '@platform/runner-host';
import { DEMO_PATHS } from '@jevi/contracts';
import account from './routes/account.js';
import agent from './routes/agent.js';
import auth from './routes/auth.js';
import demo from './routes/demo.js';
import foods from './routes/foods.js';
import hevy from './routes/hevy.js';
import mealEstimates from './routes/meal-estimates.js';
import meals from './routes/meals.js';
import recipes from './routes/recipes.js';
import routines from './routes/routines.js';
import runner from './routes/runner.js';
import savedMeals from './routes/saved-meals.js';
import weights from './routes/weights.js';
import metrics from './routes/metrics.js';
import weekly from './routes/weekly.js';
import workouts from './routes/workouts.js';
import { setSessionCookie } from './routes/cookies.js';
import { demoReadonly, isPreAuth, isWrite, rejectDuplicateSessionCookie, requireSameOriginWrites, termsPending } from './routes/guards.js';
import { installAgentHost } from './services/agent/host.js';
import { runnerHost } from './services/agent/runner.js';
import { validateSession, type Session } from './services/auth.js';
import { API_ERRORS, HEVY_WEBHOOK_PATH, HTTP_STATUS, MEAL_PHOTO, SESSION_COOKIE, VERSION } from './constants.js';
import type { AppEnv } from './app-env.js';

// errores y trazas del cliente con el titular de la cookie de sesión
const app = createPlatformApp<AppEnv>({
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
app.use('*', demoReadonly);
app.use('/api/*', rejectDuplicateSessionCookie, requireSameOriginWrites);
app.use(
  '/api/*',
  sessionGate<AppEnv, Session>({
    cookieName: SESSION_COOKIE,
    validate: validateSession,
    isPreAuth,
    hydrate: async (c, session, next) => {
      if (session.readonly && isWrite(c.req.method)) return c.json({ error: API_ERRORS.readonly }, HTTP_STATUS.forbidden);
      if (!session.readonly && termsPending(c, session.user.id)) return c.json({ error: API_ERRORS.terms }, HTTP_STATUS.forbidden);
      c.set('user', session.user);
      c.set('readonly', session.readonly);
      c.set('demo', session.demo);
      // re-emite la cookie con la caducidad sliding
      setSessionCookie(c, session.token, session.expiresAt);
      return next();
    },
  }),
);

app.route('/', runner);
app.route('/api/auth', auth);
app.route(DEMO_PATHS.status, demo);
app.route('/api/hevy', hevy);
app.route('/api/foods', foods);
app.route('/api/metrics', metrics);
app.route('/api/weights', weights);
app.route('/api/agent', agent);
app.route('/api/meal-estimates', mealEstimates);
app.route('/api/recipes', recipes);
app.route('/api/saved-meals', savedMeals);
app.route('/api/weekly', weekly);
app.route('/api/workouts', workouts);
app.route('/api/routines', routines);
app.route('/api', meals);
app.route('/api', account);

app.get('/api/version', (c) => c.json({ version: VERSION }));
app.get('/api/health', (c) => c.json({ status: 'ok', version: VERSION }));

// spa estática del build de sveltekit con fallback a 200.html
mountSpa(app);

export default app;
