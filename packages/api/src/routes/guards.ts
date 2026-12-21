// defensas del borde de /api antes del gate: cookie de sesión duplicada (cookie tossing desde un subdominio
// hermano) y escrituras que no vienen de la propia app (Sec-Fetch-Site), salvo las de máquinas con su propia auth.
// en el gate, la de los términos para escribir; tras él, el de datos de salud de las rutas de comida y peso. delante
// de todo (también fuera de /api: oauth, /mcp), la de solo lectura de las sesiones del escaparate
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { HEALTH_DATA_CONSENT, TERMS_CONSENT } from '@jevi/contracts';
import { hasActiveConsent } from '../queries/consents.js';
import { isDemoSession } from '../services/auth.js';
import type { AppEnv } from '../app-env.js';
import {
  API_ERRORS,
  DEMO_ALLOWED_WRITES,
  DEMO_DENIED_PATHS,
  DEMO_DENIED_PREFIXES,
  DEMO_SAFE_METHODS,
  HTTP_STATUS,
  MACHINE_WRITE_PATHS,
  MACHINE_WRITE_PREFIXES,
  PRE_AUTH_PATHS,
  PRE_AUTH_PREFIXES,
  SESSION_COOKIE,
  TERMS_EXEMPT_WRITES,
} from '../constants.js';

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);
const SAME_ORIGIN = 'same-origin';
const SEC_FETCH_SITE = 'sec-fetch-site';
const COOKIE_SEPARATOR = ';';

const matches = (path: string, exact: ReadonlySet<string>, prefixes: readonly string[]): boolean =>
  exact.has(path) || prefixes.some((prefix) => path.startsWith(prefix));

export const isPreAuth = (path: string): boolean => matches(path, PRE_AUTH_PATHS, PRE_AUTH_PREFIXES);
export const isWrite = (method: string): boolean => !SAFE_METHODS.has(method);

// lo que una sesión del escaparate no hace: escribir (salvo salir de ella) y las lecturas sensibles o con efectos
export const demoDenied = (method: string, path: string): boolean =>
  (!DEMO_SAFE_METHODS.has(method) && !DEMO_ALLOWED_WRITES.has(`${method} ${path}`)) || matches(path, DEMO_DENIED_PATHS, DEMO_DENIED_PREFIXES);

// central, antes que cualquier ruta: la sesión se mira solo si la petición le estaría vedada
export const demoReadonly: MiddlewareHandler = async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  return token && demoDenied(c.req.method, c.req.path) && isDemoSession(token, Date.now())
    ? c.json({ error: API_ERRORS.demoReadonly }, HTTP_STATUS.forbidden)
    : next();
};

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

// una escritura sin los términos vigentes aceptados, fuera de TERMS_EXEMPT_WRITES (el gate la para)
export const termsPending = (c: Context, userId: number): boolean =>
  isWrite(c.req.method) && !TERMS_EXEMPT_WRITES.some((route) => route.test(`${c.req.method} ${c.req.path}`)) && !hasActiveConsent(userId, TERMS_CONSENT);

// rgpd art. 9: sin el consentimiento de salud vigente no se lee ni se escribe nada de salud (el mismo que pide hevy), ni
// sin los términos (una escritura ya los pasó en el gate; la sesión de solo lectura del escaparate no los acepta)
export const requireHealthConsent: MiddlewareHandler<AppEnv> = async (c, next) => {
  const userId = c.get('user').id;
  if (!c.get('readonly') && !isWrite(c.req.method) && !hasActiveConsent(userId, TERMS_CONSENT)) return c.json({ error: API_ERRORS.terms }, HTTP_STATUS.forbidden);
  return hasActiveConsent(userId, HEALTH_DATA_CONSENT) ? next() : c.json({ error: API_ERRORS.consent }, HTTP_STATUS.forbidden);
};
