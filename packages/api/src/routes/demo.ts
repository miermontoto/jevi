// el escaparate (/api/demo, pre-auth): si se puede abrir una demostración y abrirla, sin login en mier id. solo con
// DEMO_ENABLED=1 y la cuenta sembrada (seed-demo); la sesión es la del login de siempre (misma cookie y atributos)
// pero de solo lectura, DEMO_SESSION_TTL_MS sin deslizarse, y cada cliente abre unas pocas por ventana. la ip solo
// vive en memoria, como clave del tope
import { Hono, type Context } from 'hono';
import { rateLimitKey } from '@platform/oauth-as';
import type { DemoStatusResponse } from '@jevi/contracts';
import { config } from '../config.js';
import { createDemoSession, findDemoUser } from '../services/auth.js';
import { WindowLimiter } from '../rate-limit.js';
import { setSessionCookie } from './cookies.js';
import { API_ERRORS, DEMO_SESSION_LIMIT, HTTP_STATUS, REAL_IP_HEADER } from '../constants.js';
import type { AppEnv } from '../app-env.js';

// sin la cabecera del proxy (desarrollo, tests) todos comparten una clave
const LOCAL_CLIENT = 'local';
const GLOBAL_KEY = 'all';

const clientLimiter = new WindowLimiter(DEMO_SESSION_LIMIT.client.max, DEMO_SESSION_LIMIT.client.windowMs);
const globalLimiter = new WindowLimiter(DEMO_SESSION_LIMIT.global.max, DEMO_SESSION_LIMIT.global.windowMs);

const available = (): boolean => config.demoEnabled && findDemoUser() !== null;
const notFound = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);

const demo = new Hono<AppEnv>();

demo.get('/', (c) => c.json<DemoStatusResponse>({ available: available() }));

demo.post('/session', (c) => {
  if (!config.demoEnabled) return notFound(c);
  if (!clientLimiter.take(rateLimitKey(c.req.header(REAL_IP_HEADER) || LOCAL_CLIENT)) || !globalLimiter.take(GLOBAL_KEY)) {
    return c.json({ error: API_ERRORS.rateLimited }, HTTP_STATUS.tooManyRequests);
  }
  const session = createDemoSession();
  if (!session) return notFound(c);
  setSessionCookie(c, session.token, session.expiresAt);
  return c.body(null, HTTP_STATUS.noContent);
});

export default demo;
