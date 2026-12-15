// defensas del borde de /api antes del gate: cookie de sesión duplicada (cookie tossing desde un subdominio
// hermano) y escrituras que no vienen de la propia app (Sec-Fetch-Site), salvo las de máquinas con su propia auth.
// tras el gate, el de datos de salud de las rutas de comida y peso
import type { MiddlewareHandler } from 'hono';
import { HEALTH_DATA_CONSENT } from '@jevi/contracts';
import { hasActiveConsent } from '../queries/consents.js';
import type { AppEnv } from '../app-env.js';
import {
  API_ERRORS,
  HTTP_STATUS,
  MACHINE_WRITE_PATHS,
  MACHINE_WRITE_PREFIXES,
  PRE_AUTH_PATHS,
  PRE_AUTH_PREFIXES,
  SESSION_COOKIE,
} from '../constants.js';

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);
const SAME_ORIGIN = 'same-origin';
const SEC_FETCH_SITE = 'sec-fetch-site';
const COOKIE_SEPARATOR = ';';

const matches = (path: string, exact: ReadonlySet<string>, prefixes: readonly string[]): boolean =>
  exact.has(path) || prefixes.some((prefix) => path.startsWith(prefix));

export const isPreAuth = (path: string): boolean => matches(path, PRE_AUTH_PATHS, PRE_AUTH_PREFIXES);
export const isWrite = (method: string): boolean => !SAFE_METHODS.has(method);

// con dos cookies de sesión no se elige ninguna: una la plantó otro
export const rejectDuplicateSessionCookie: MiddlewareHandler = async (c, next) => {
  const sent = (c.req.header('cookie') ?? '')
    .split(COOKIE_SEPARATOR)
    .filter((part) => part.trimStart().startsWith(`${SESSION_COOKIE}=`)).length;
  return sent > 1 ? c.json({ error: API_ERRORS.duplicateSession }, HTTP_STATUS.badRequest) : next();
};

export const requireSameOriginWrites: MiddlewareHandler = async (c, next) =>
  !isWrite(c.req.method) ||
  matches(c.req.path, MACHINE_WRITE_PATHS, MACHINE_WRITE_PREFIXES) ||
  c.req.header(SEC_FETCH_SITE) === SAME_ORIGIN
    ? next()
    : c.json({ error: API_ERRORS.crossSite }, HTTP_STATUS.forbidden);

// también una lectura: la exportación, que una navegación de otro sitio dejaría en las descargas del titular
export const requireSameOrigin: MiddlewareHandler = async (c, next) =>
  c.req.header(SEC_FETCH_SITE) === SAME_ORIGIN ? next() : c.json({ error: API_ERRORS.crossSite }, HTTP_STATUS.forbidden);

// rgpd art. 9: sin el consentimiento de salud vigente no se lee ni se escribe nada de salud (el mismo que pide hevy)
export const requireHealthConsent: MiddlewareHandler<AppEnv> = async (c, next) =>
  hasActiveConsent(c.get('user').id, HEALTH_DATA_CONSENT) ? next() : c.json({ error: API_ERRORS.consent }, HTTP_STATUS.forbidden);
