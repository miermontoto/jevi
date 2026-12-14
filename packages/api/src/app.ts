// composición de la api de jevi sobre el hono base de @platform/core-api. privada: todo /api pasa por el gate de
// sesión salvo lo pre-auth (sondas, login, máquinas con su propia auth); la spa es pública y se monta la última
import { getCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { createPlatformApp, mountSpa, sessionGate } from '@platform/core-api';
import account from './routes/account.js';
import agent from './routes/agent.js';
import auth from './routes/auth.js';
import foods from './routes/foods.js';
import hevy from './routes/hevy.js';
import mealEstimates from './routes/meal-estimates.js';
import meals from './routes/meals.js';
import weights from './routes/weights.js';
import { setSessionCookie } from './routes/cookies.js';
import { isPreAuth, isWrite, rejectDuplicateSessionCookie, requireSameOriginWrites } from './routes/guards.js';
import { validateSession, type Session } from './services/auth.js';
import { API_ERRORS, HEVY_WEBHOOK_PATH, HTTP_STATUS, SESSION_COOKIE, VERSION } from './constants.js';
import type { AppEnv } from './app-env.js';

// errores y trazas del cliente con el titular de la cookie de sesión
const app = createPlatformApp<AppEnv>({
  clientTelemetry: {
    identify: (c) => {
      const token = getCookie(c, SESSION_COOKIE);
      return token ? validateSession(token)?.userId : undefined;
    },
  },
  // el webhook corta a su HEVY_WEBHOOK_MAX_BYTES sin pasar antes por el MiB del resto de /api
  bodyLimit: { exempt: [HEVY_WEBHOOK_PATH] },
});

// el csp va en el html (kit.csp); aquí lo que un meta no puede: frame-ancestors vía x-frame-options, hsts, nosniff…
app.use('*', secureHeaders({ xFrameOptions: 'DENY' }));
app.use('/api/*', rejectDuplicateSessionCookie, requireSameOriginWrites);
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

app.route('/api/auth', auth);
app.route('/api/hevy', hevy);
app.route('/api/foods', foods);
app.route('/api/weights', weights);
app.route('/api/agent', agent);
app.route('/api/meal-estimates', mealEstimates);
app.route('/api', meals);
app.route('/api', account);

app.get('/api/version', (c) => c.json({ version: VERSION }));
app.get('/api/health', (c) => c.json({ status: 'ok', version: VERSION }));

// spa estática del build de sveltekit con fallback a 200.html
mountSpa(app);

export default app;
