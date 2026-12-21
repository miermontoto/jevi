// login con mier id (oidc, authorization code + pkce vía @platform/oidc-rp). el state, verifier, nonce y returnTo
// viajan en una cookie __Host- corta; al volver se resuelve o crea el titular y se abre la sesión local con el auth_time
// del id_token. el step-up de borrar la cuenta (/reauth) vuelve por el mismo callback con ra en la cookie: un login nuevo
// del titular de la sesión solo renueva su auth_time
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { createOidcClient, type OidcClient } from '@platform/oidc-rp';
import { createLogger } from '@platform/observability';
import { REAUTH_PARAM, REAUTH_RETURN_PATH, safeOwnPath, type LoginError, type ReauthResult } from '@jevi/contracts';
import { config } from '../config.js';
import { recordAudit } from '../queries/audit.js';
import { setSessionAuthTime } from '../queries/sessions.js';
import { getUser } from '../queries/users.js';
import { createSession, deleteSession, findOrCreateUserByOidc, validateSession } from '../services/auth.js';
import { HOST_COOKIE, setSessionCookie } from './cookies.js';
import {
  DELETE_REAUTH_MAX_AGE_S,
  LOGIN_PATH,
  MS_PER_S,
  OIDC_REAUTH_PROMPT,
  OIDC_STATE_COOKIE,
  OIDC_STATE_TTL_S,
  SESSION_COOKIE,
} from '../constants.js';
import type { AppEnv } from '../app-env.js';

// solo el mensaje de un fallo: los errores de jose llevan dentro los claims del id_token (correo, nombre)
const log = createLogger('oidc');

// ra marca el step-up; la frescura que exige el callback sale de DELETE_REAUTH_MAX_AGE_S, nunca de esta cookie. un nonce
// vacío apagaría su comprobación en completeLogin
const loginStateSchema = z.object({ s: z.string().min(1), v: z.string().min(1), n: z.string().min(1), r: z.string().optional(), ra: z.literal(true).optional() });
type LoginState = z.infer<typeof loginStateSchema>;

// cliente perezoso: config se lee al usarse y el cliente (con su discovery cacheado) se rehace si cambia
let cached: { key: string; client: OidcClient } | null = null;
function oidcClient(): OidcClient | null {
  const cfg = config.oidc;
  if (!cfg) return null;
  const key = JSON.stringify(cfg);
  if (cached?.key !== key) cached = { key, client: createOidcClient(cfg) };
  return cached.client;
}

// origen contra el que se valida returnTo: el público si está configurado, si no el de la propia petición
const ownOrigin = (c: Context<AppEnv>): string => config.publicOrigin ?? new URL(c.req.url).origin;

// la cookie la puede reescribir el navegador: lo que no tenga la forma no vale
function savedState(raw: string | undefined): LoginState | null {
  try {
    const parsed = loginStateSchema.safeParse(JSON.parse(raw ?? ''));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const saveState = (c: Context<AppEnv>, state: LoginState): void => setCookie(c, OIDC_STATE_COOKIE, JSON.stringify(state), { ...HOST_COOKIE, maxAge: OIDC_STATE_TTL_S });

const callbackParams = (c: Context<AppEnv>, saved: LoginState) => ({
  code: c.req.query('code') ?? '',
  state: c.req.query('state') ?? '',
  expectedState: saved.s,
  codeVerifier: saved.v,
  nonce: saved.n,
});

const authDate = (authTime: number | undefined): Date | null => (authTime === undefined ? null : new Date(authTime * MS_PER_S));

const oidc = new Hono<AppEnv>();

const toLogin = (c: Context<AppEnv>, reason: LoginError) => c.redirect(`${LOGIN_PATH}?error=${reason}`);
const toReauthReturn = (c: Context<AppEnv>, result: ReauthResult) => c.redirect(`${REAUTH_RETURN_PATH}?${REAUTH_PARAM}=${result}`);

oidc.get('/login', async (c) => {
  const client = oidcClient();
  if (!client) return toLogin(c, 'unconfigured');
  const start = await client.beginLogin();
  saveState(c, { s: start.state, v: start.codeVerifier, n: start.nonce, r: safeOwnPath(c.req.query('returnTo'), ownOrigin(c)) });
  return c.redirect(start.url);
});

// pre-auth como todo /api/auth: la sesión se valida aquí; la de solo lectura no borra, así que tampoco se re-autentica
oidc.get('/reauth', async (c) => {
  const session = validateSession(getCookie(c, SESSION_COOKIE) ?? '');
  if (!session) return c.redirect(`${LOGIN_PATH}?next=${encodeURIComponent(REAUTH_RETURN_PATH)}`);
  const client = oidcClient();
  if (session.readonly || !client) return toReauthReturn(c, 'failed');
  try {
    const start = await client.beginLogin({ prompt: OIDC_REAUTH_PROMPT, maxAge: DELETE_REAUTH_MAX_AGE_S });
    saveState(c, { s: start.state, v: start.codeVerifier, n: start.nonce, ra: true });
    return c.redirect(start.url);
  } catch (err) {
    log.warn(`step-up sin arrancar (titular ${session.userId}): ${(err as Error).message}`);
    return toReauthReturn(c, 'failed');
  }
});

oidc.get('/callback', (c) => {
  const saved = savedState(getCookie(c, OIDC_STATE_COOKIE));
  deleteCookie(c, OIDC_STATE_COOKIE, HOST_COOKIE);
  const client = oidcClient();
  if (!client) return toLogin(c, 'unconfigured');
  if (!saved) return toLogin(c, 'oidc');
  return saved.ra ? finishReauth(c, client, saved) : finishLogin(c, client, saved);
});

async function finishLogin(c: Context<AppEnv>, client: OidcClient, saved: LoginState): Promise<Response> {
  try {
    const claims = await client.completeLogin(callbackParams(c, saved));
    const user = findOrCreateUserByOidc(claims);
    // un login nuevo sustituye la sesión que tuviera este navegador
    const previous = getCookie(c, SESSION_COOKIE);
    if (previous) deleteSession(previous);
    const session = createSession(user.id, c.req.header('user-agent'));
    setSessionAuthTime(user.id, session.token, authDate(claims.authTime));
    setSessionCookie(c, session.token, session.expiresAt);
    recordAudit(user.id, 'login');
    // se re-valida al salir: la cookie de estado viene del navegador
    return c.redirect(safeOwnPath(saved.r, ownOrigin(c)));
  } catch (err) {
    log.warn(`callback fallido: ${(err as Error).message}`);
    return toLogin(c, 'oidc');
  }
}

// el login nuevo tiene que ser del titular de la sesión de este navegador: ni se cambia ni se crea sesión, solo se
// renueva su auth_time, y se vuelve a la ruta fija de borrar la cuenta
async function finishReauth(c: Context<AppEnv>, client: OidcClient, saved: LoginState): Promise<Response> {
  const token = getCookie(c, SESSION_COOKIE) ?? '';
  const session = validateSession(token);
  if (!session || session.readonly) return toReauthReturn(c, 'failed');
  try {
    const { sub, authTime } = await client.completeLogin({ ...callbackParams(c, saved), maxAge: DELETE_REAUTH_MAX_AGE_S });
    if (getUser(session.userId)?.oidcSub !== sub) {
      log.warn(`step-up con otra cuenta de mier id (titular ${session.userId})`);
      return toReauthReturn(c, 'failed');
    }
    setSessionAuthTime(session.userId, token, authDate(authTime));
    recordAudit(session.userId, 'reauth');
    return toReauthReturn(c, 'done');
  } catch (err) {
    log.warn(`step-up fallido (titular ${session.userId}): ${(err as Error).message}`);
    return toReauthReturn(c, 'failed');
  }
}

export default oidc;
