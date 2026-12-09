// login con mier id (oidc, authorization code + pkce vía @platform/oidc-rp). el state, verifier, nonce y returnTo
// viajan en una cookie __Host- corta; al volver se resuelve o crea el titular y se abre la sesión local
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createOidcClient, type OidcClient } from '@platform/oidc-rp';
import { createLogger } from '@platform/observability';
import type { LoginError } from '@jevi/contracts';
import { config } from '../config.js';
import { recordAudit } from '../queries/audit.js';
import { createSession, deleteSession, findOrCreateUserByOidc } from '../services/auth.js';
import { HOST_COOKIE, setSessionCookie } from './cookies.js';
import { LOGIN_PATH, OIDC_STATE_COOKIE, OIDC_STATE_TTL_S, SESSION_COOKIE } from '../constants.js';
import type { AppEnv } from '../app-env.js';

const log = createLogger('oidc');
// path propio: ni protocol-relative (//) ni con barra invertida (/\), que el navegador trata como //
const OWN_PATH_RE = /^\/(?![/\\])/;

interface LoginState {
  s: string;
  v: string;
  n: string;
  r: string | null;
}

// cliente perezoso: config se lee al usarse y el cliente (con su discovery cacheado) se rehace si cambia
let cached: { key: string; client: OidcClient } | null = null;
function oidcClient(): OidcClient | null {
  const cfg = config.oidc;
  if (!cfg) return null;
  const key = JSON.stringify(cfg);
  if (cached?.key !== key) cached = { key, client: createOidcClient(cfg) };
  return cached.client;
}

const safeReturn = (value: string | null): string => (value && OWN_PATH_RE.test(value) ? value : '/');

const oidc = new Hono<AppEnv>();

const toLogin = (c: Context<AppEnv>, reason: LoginError) => c.redirect(`${LOGIN_PATH}?error=${reason}`);

oidc.get('/login', async (c) => {
  const client = oidcClient();
  if (!client) return toLogin(c, 'unconfigured');
  const start = await client.beginLogin();
  const state: LoginState = { s: start.state, v: start.codeVerifier, n: start.nonce, r: c.req.query('returnTo') ?? null };
  setCookie(c, OIDC_STATE_COOKIE, JSON.stringify(state), { ...HOST_COOKIE, maxAge: OIDC_STATE_TTL_S });
  return c.redirect(start.url);
});

oidc.get('/callback', async (c) => {
  const raw = getCookie(c, OIDC_STATE_COOKIE);
  deleteCookie(c, OIDC_STATE_COOKIE, HOST_COOKIE);
  const client = oidcClient();
  if (!client) return toLogin(c, 'unconfigured');
  if (!raw) return toLogin(c, 'oidc');
  try {
    const saved = JSON.parse(raw) as LoginState;
    const claims = await client.completeLogin({
      code: c.req.query('code') ?? '',
      state: c.req.query('state') ?? '',
      expectedState: saved.s,
      codeVerifier: saved.v,
      nonce: saved.n,
    });
    const user = findOrCreateUserByOidc(claims);
    // un login nuevo sustituye la sesión que tuviera este navegador
    const previous = getCookie(c, SESSION_COOKIE);
    if (previous) deleteSession(previous);
    const session = createSession(user.id, c.req.header('user-agent'));
    setSessionCookie(c, session.token, session.expiresAt);
    recordAudit(user.id, 'login');
    return c.redirect(safeReturn(saved.r));
  } catch (err) {
    log.warn('callback fallido:', err);
    return toLogin(c, 'oidc');
  }
});

export default oidc;
