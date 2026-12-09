// conexión con hevy (/api/hevy/*): estado, entrenos recientes y desconexión detrás del gate; el start del oauth con
// sesión; el callback pre-auth valida él mismo la sesión y el state atado a ella (una navegación cross-site no lleva
// Sec-Fetch-Site same-origin); el webhook pre-auth (máquina) solo se fía de su hmac sobre el cuerpo crudo
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { createLogger } from '@platform/observability';
import {
  HEVY_CONNECTED_PARAM,
  HEVY_ERROR_PARAM,
  HEVY_RELINK_PARAM,
  type HevyConnectError,
  type HevyStatusResponse,
  type HevyWorkoutsResponse,
} from '@jevi/contracts';
import { config } from '../config.js';
import { validateSession } from '../services/auth.js';
import { disconnectHevy, hasHealthConsent, hevyAuthorizeUrl, hevyStatus, linkHevyAccount, recentHevyWorkouts } from '../services/hevy/connect.js';
import { receiveHevyWorkout } from '../services/hevy/sync.js';
import { HOST_COOKIE } from './cookies.js';
import {
  API_ERRORS,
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
const STATE_BYTES = 32;
const RELINK_ON = '1';
const CONNECTED_ON = '1';
const WEBHOOK_EVENT = 'workout.created';
const PAYLOAD_TOO_LARGE = 413;

// state del oauth, la sesión a la que se ata (sha256 de su token) y si el titular confirmó mover la cuenta
interface HevyState {
  s: string;
  sid: string;
  r: boolean;
}

const stateSchema = z.object({ s: z.string(), sid: z.string(), r: z.boolean() });
const webhookSchema = z.object({ type: z.string(), workoutId: z.string().min(1), userId: z.string().min(1) });

const sessionId = (token: string) => createHash('sha256').update(token).digest('hex');

// comparación en tiempo constante (la longitud sí se filtra, como en el ejemplo de hevy)
const sameText = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

const parseJson = (raw: string | undefined): unknown => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const toSettings = (c: Context, query: Record<string, string>) => c.redirect(`${HEVY_SETTINGS_PATH}?${new URLSearchParams(query)}`);
const fail = (c: Context, reason: HevyConnectError) => toSettings(c, { [HEVY_ERROR_PARAM]: reason });

const hevy = new Hono<AppEnv>();

hevy.get('/', (c) => c.json<HevyStatusResponse>(hevyStatus(c.get('user').id)));

hevy.get('/workouts', (c) => c.json<HevyWorkoutsResponse>({ workouts: recentHevyWorkouts(c.get('user').id) }));

hevy.get('/oauth/start', (c) => {
  if (c.get('readonly')) return fail(c, 'readonly');
  if (!hasHealthConsent(c.get('user').id)) return fail(c, 'consent');
  const state = randomBytes(STATE_BYTES).toString('base64url');
  const url = hevyAuthorizeUrl(state);
  if (!url) return fail(c, 'unconfigured');
  const saved: HevyState = { s: state, sid: sessionId(getCookie(c, SESSION_COOKIE) ?? ''), r: c.req.query(HEVY_RELINK_PARAM) === RELINK_ON };
  setCookie(c, HEVY_STATE_COOKIE, JSON.stringify(saved), { ...HOST_COOKIE, maxAge: HEVY_STATE_TTL_S });
  return c.redirect(url);
});

hevy.get('/oauth/callback', async (c) => {
  const saved = stateSchema.safeParse(parseJson(getCookie(c, HEVY_STATE_COOKIE)));
  deleteCookie(c, HEVY_STATE_COOKIE, HOST_COOKIE);
  const token = getCookie(c, SESSION_COOKIE) ?? '';
  const session = token ? validateSession(token) : null;
  if (!session) return c.redirect(`${LOGIN_PATH}?next=${encodeURIComponent(HEVY_SETTINGS_PATH)}`);
  if (session.readonly) return fail(c, 'readonly');
  if (c.req.query('error')) return fail(c, 'denied');
  if (!saved.success || !sameText(saved.data.s, c.req.query('state') ?? '')) return fail(c, 'state');
  if (!sameText(saved.data.sid, sessionId(token))) return fail(c, 'session');
  if (!hasHealthConsent(session.userId)) return fail(c, 'consent');
  const code = c.req.query('code');
  if (!code) return fail(c, 'exchange');
  try {
    const outcome = await linkHevyAccount(session.userId, code, saved.data.r);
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
