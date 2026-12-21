// rutas pre-auth de cuenta (/api/auth/*): login oidc y logout, que funciona con o sin sesión válida (y es lo único que
// escribe una sesión del escaparate: salir de ella, sin apunte en el audit de la cuenta sintética)
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { recordAudit } from '../queries/audit.js';
import { deleteSession, validateSession } from '../services/auth.js';
import { clearSessionCookie } from './cookies.js';
import oidc from './oidc.js';
import { HTTP_STATUS, SESSION_COOKIE } from '../constants.js';
import type { AppEnv } from '../app-env.js';

const auth = new Hono<AppEnv>();

auth.route('/oidc', oidc);

auth.post('/logout', (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  const session = token ? validateSession(token) : null;
  if (session) {
    deleteSession(session.token);
    if (!session.demo) recordAudit(session.userId, 'logout');
  }
  clearSessionCookie(c);
  return c.body(null, HTTP_STATUS.noContent);
});

export default auth;
