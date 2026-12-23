// conexión con hevy (/api/hevy/*): estado, entrenos (por páginas, o uno por su id en la query) y desconexión detrás del gate; el start del oauth con
// sesión y solo desde jevi (Sec-Fetch-Site same-origin o none: otra web no puede lanzar un relink); el callback
// pre-auth valida él mismo la sesión y el state de un solo uso atado a ella (vuelve de hevy como navegación
// cross-site); start y callback con tope por titular. el webhook pre-auth (máquina) solo se fía de su hmac sobre el
// cuerpo crudo
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { createLogger } from '@platform/observability';
import {
  HEALTH_DATA_CONSENT,
  HEVY_CONNECTED_PARAM,
  HEVY_ERROR_PARAM,
  HEVY_RELINK_PARAM,
  HEVY_WORKOUTS_QUERY,
  type HevyConnectError,
  type HevyStatusResponse,
  type HevyWorkoutsResponse,
} from '@jevi/contracts';
import { config } from '../config.js';
import { consentInForce } from '../queries/consents.js';
import { validateSession } from '../services/auth.js';
import { disconnectHevy, hevyStatus, hevyWorkoutById, hevyWorkoutsPage, linkHevyAccount, startHevyConnect, takeHevyConnect } from '../services/hevy/connect.js';
import { WindowLimiter } from '../rate-limit.js';
import { receiveHevyWorkout } from '../services/hevy/sync.js';
import { HOST_COOKIE } from './cookies.js';
import { requireHealthConsent } from './guards.js';
import {
  API_ERRORS,
  HEVY_CODE_PATTERN,
  HEVY_CONNECT_LIMIT,
  HEVY_ID_MAX_CHARS,
  HEVY_SETTINGS_PATH,
  HEVY_SIGNATURE_HEADER,
  HEVY_SIGNATURE_PREFIX,
  HEVY_STATE_COOKIE,
  HEVY_STATE_TTL_S,
  HEVY_WEBHOOK_MAX_BYTES,
  HTTP_STATUS,
  LOGIN_PATH,
  SESSION_COOKIE,
} from '../constants.js';
import type { AppEnv } from '../app-env.js';

const log = createLogger('hevy');
// el cursor: `<ms>.<id>`, o solo `<ms>` para saltar a una fecha
const CURSOR_RE = /^(\d{1,15})(?:\.(.+))?$/;
const workoutsQuery = z.object({
  [HEVY_WORKOUTS_QUERY.id]: z.string().min(1).max(HEVY_ID_MAX_CHARS).optional(),
  [HEVY_WORKOUTS_QUERY.before]: z
    .string()
    .regex(CURSOR_RE)
    .transform((raw) => {
      const [, ms, id = ''] = CURSOR_RE.exec(raw)!;
      return { startTime: new Date(Number(ms)), id };
    })
    .optional(),
});
const RELINK_ON = '1';
const CONNECTED_ON = '1';
const WEBHOOK_EVENT = 'workout.created';
const PAYLOAD_TOO_LARGE = 413;
const SEC_FETCH_SITE = 'sec-fetch-site';
// navegación desde jevi o escrita a mano; cross-site (u otra web) no
const START_SITES: ReadonlySet<string> = new Set(['same-origin', 'none']);

const connectLimiter = new WindowLimiter(HEVY_CONNECT_LIMIT.max, HEVY_CONNECT_LIMIT.windowMs);
const webhookSchema = z.object({ type: z.string(), workoutId: z.string().min(1), userId: z.string().min(1) });

const sessionId = (token: string) => createHash('sha256').update(token).digest('hex');

// comparación en tiempo constante (la longitud sí se filtra, como en el ejemplo de hevy)
const sameText = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const toSettings = (c: Context, query: Record<string, string>) => c.redirect(`${HEVY_SETTINGS_PATH}?${new URLSearchParams(query)}`);
const fail = (c: Context, reason: HevyConnectError) => toSettings(c, { [HEVY_ERROR_PARAM]: reason });

const hevy = new Hono<AppEnv>();

hevy.get('/', (c) => c.json<HevyStatusResponse>(hevyStatus(c.get('user').id)));

hevy.get('/workouts', requireHealthConsent, (c) => {
  const query = workoutsQuery.safeParse(c.req.query());
  if (!query.success) return c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
  const userId = c.get('user').id;
  return c.json<HevyWorkoutsResponse>(query.data.id ? hevyWorkoutById(userId, query.data.id) : hevyWorkoutsPage(userId, query.data.before));
});

hevy.get('/oauth/start', (c) => {
  if (!START_SITES.has(c.req.header(SEC_FETCH_SITE) ?? '')) return c.json({ error: API_ERRORS.crossSite }, HTTP_STATUS.forbidden);
  const userId = c.get('user').id;
  if (c.get('readonly')) return fail(c, 'readonly');
  if (!consentInForce(userId, HEALTH_DATA_CONSENT)) return fail(c, 'consent');
  if (!connectLimiter.take(`start:${userId}`)) return fail(c, 'rate_limited');
  const started = startHevyConnect(sessionId(getCookie(c, SESSION_COOKIE) ?? ''), c.req.query(HEVY_RELINK_PARAM) === RELINK_ON);
  if (!started) return fail(c, 'unconfigured');
  setCookie(c, HEVY_STATE_COOKIE, started.state, { ...HOST_COOKIE, maxAge: HEVY_STATE_TTL_S });
  return c.redirect(started.url);
});

hevy.get('/oauth/callback', async (c) => {
  const cookieState = getCookie(c, HEVY_STATE_COOKIE) ?? '';
  deleteCookie(c, HEVY_STATE_COOKIE, HOST_COOKIE);
  const token = getCookie(c, SESSION_COOKIE) ?? '';
  const session = token ? validateSession(token) : null;
  if (!session) return c.redirect(`${LOGIN_PATH}?next=${encodeURIComponent(HEVY_SETTINGS_PATH)}`);
  if (session.readonly) return fail(c, 'readonly');
  if (!connectLimiter.take(`callback:${session.userId}`)) return fail(c, 'rate_limited');
  // la cookie ata el navegador; el registro en servidor, la sesión y el solo uso: una repetición no llega a hevy
  const state = c.req.query('state') ?? '';
  const pending = cookieState && sameText(cookieState, state) ? takeHevyConnect(state) : null;
  if (c.req.query('error')) return fail(c, 'denied');
  if (!pending) return fail(c, 'state');
  if (!sameText(pending.sid, sessionId(token))) return fail(c, 'session');
  if (!consentInForce(session.userId, HEALTH_DATA_CONSENT)) return fail(c, 'consent');
  const code = c.req.query('code') ?? '';
  if (!HEVY_CODE_PATTERN.test(code)) return fail(c, 'exchange');
  try {
    const outcome = await linkHevyAccount(session.userId, code, pending.relink);
    return outcome === 'connected' ? toSettings(c, { [HEVY_CONNECTED_PARAM]: CONNECTED_ON }) : fail(c, 'linked_elsewhere');
  } catch (err) {
    log.warn(`callback de hevy fallido (titular ${session.userId}):`, err);
    return fail(c, 'exchange');
  }
});

// 200 al momento (hevy reintenta todo lo que no lo sea y acaba quitando el webhook): lo firmado pero desconocido se
// ignora; lo no firmado, 401
hevy.post('/webhook', bodyLimit({ maxSize: HEVY_WEBHOOK_MAX_BYTES, onError: (c) => c.body(null, PAYLOAD_TOO_LARGE) }), async (c) => {
  const secret = config.hevy?.clientSecret;
  if (!secret) return c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
  const raw = Buffer.from(await c.req.arrayBuffer());
  const expected = `${HEVY_SIGNATURE_PREFIX}${createHmac('sha256', secret).update(raw).digest('hex')}`;
  if (!sameText(c.req.header(HEVY_SIGNATURE_HEADER) ?? '', expected)) return c.json({ error: API_ERRORS.badSignature }, HTTP_STATUS.unauthorized);
  const event = webhookSchema.safeParse(parseJson(raw.toString('utf8')));
  if (event.success && event.data.type === WEBHOOK_EVENT) receiveHevyWorkout(event.data.userId, event.data.workoutId);
  else log.warn('webhook de hevy firmado con una forma desconocida: ignorado');
  return c.body(null, HTTP_STATUS.ok);
});

hevy.post('/disconnect', (c) => {
  disconnectHevy(c.get('user').id);
  return c.body(null, HTTP_STATUS.noContent);
});

export default hevy;
