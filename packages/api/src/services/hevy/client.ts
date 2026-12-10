// cliente tipado de la api de hevy: un presupuesto global de peticiones con backoff de ventana ante 429/5xx, el
// endpoint de tokens oauth y el adaptador que lleva los sobres dispares de cada endpoint ({workouts}, {events},
// {data}, el entreno pelado…) a una forma común. la forma de cada objeto se valida donde se usa (sync)
import { config } from '../../config.js';
import { HEVY_API_URL, HEVY_BUDGET, HEVY_MAX_PAGE_COUNT, HEVY_PAGE_SIZE, HEVY_REQUEST_TIMEOUT_MS, HEVY_TEMPLATE_PAGE_SIZE, HEVY_TOKEN_URL } from '../../constants.js';
import type { components, paths } from './openapi.js';

type Schemas = components['schemas'];
export type HevyWorkout = Schemas['Workout'];
export type HevyRoutine = Schemas['Routine'];
export type HevyTemplate = Schemas['ExerciseTemplate'];
export type HevyBodyMeasurement = Schemas['BodyMeasurement'];
export type HevyUserInfo = Schemas['UserInfo'];
export type HevyWorkoutEvent = Schemas['PaginatedWorkoutEvents']['events'][number];

// cuerpo del 200 de un GET de la spec
type Ok<P extends keyof paths> = paths[P] extends { get: { responses: { 200: { content: { 'application/json': infer B } } } } } ? B : never;

// clave del array de cada listado paginado
const PAGED = {
  '/v1/workouts': 'workouts',
  '/v1/workouts/events': 'events',
  '/v1/routines': 'routines',
  '/v1/exercise_templates': 'exercise_templates',
  '/v1/body_measurements': 'body_measurements',
} as const;
type PagedPath = keyof typeof PAGED;
type Item<P extends PagedPath> = NonNullable<Ok<P>[(typeof PAGED)[P] & keyof Ok<P>]> extends (infer I)[] ? I : never;

export interface HevyPage<T> {
  page: number;
  pageCount: number;
  items: T[];
}

const API_PATH_PREFIX = '/v1';
const BEARER = 'Bearer ';
const JSON_TYPE = 'application/json';
const FORM_TYPE = 'application/x-www-form-urlencoded';
const INVALID_GRANT = 'invalid_grant';
const AUTHORIZATION_CODE = 'authorization_code';
const HTTP = { unauthorized: 401, notFound: 404, tooMany: 429, serverError: 500 } as const;

export class HevyHttpError extends Error {
  constructor(readonly status: number) {
    super(`hevy respondió ${status}`);
  }
}
// el refresh token ya no vale (revocado o reutilizado): la conexión queda rota hasta reconectar
export class HevyInvalidGrantError extends Error {}
// una respuesta con una forma que jevi no conoce: no se aplica nada (fail closed)
export class HevyShapeError extends Error {}
// el presupuesto no deja hueco dentro de la espera admitida
export class HevyBusyError extends Error {}
// el endpoint de tokens rechazó algo que no es el grant (cliente o secreto, petición): es de la configuración de
// jevi, no de la conexión del titular, así que no rompe ninguna; se relanza y queda en el log
export class HevyConfigError extends Error {}

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const realClock: Clock = { now: Date.now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

export interface RequestBudget {
  /** reserva un hueco y espera a su turno; con maxWaitMs lanza HevyBusyError en vez de esperar más */
  take(maxWaitMs?: number): Promise<void>;
  /** ninguna petición nueva hasta dentro de ms */
  pause(ms: number): void;
}

// a lo sumo `requests` peticiones en cualquier ventana de `windowMs`: un anillo con la hora de las últimas
// reservas (la k-ésima no sale antes de que la k-requests cumpla una ventana). un bucket con recarga continua
// dejaría pasar su capacidad más lo recargado dentro de la ventana fija de hevy
export function createRequestBudget({ requests, windowMs }: { requests: number; windowMs: number }, clock: Clock = realClock): RequestBudget {
  const slots = new Float64Array(requests).fill(Number.NEGATIVE_INFINITY);
  let next = 0;
  let pausedUntil = 0;
  return {
    take(maxWaitMs = Number.POSITIVE_INFINITY) {
      const now = clock.now();
      const at = Math.max(now, slots[next]! + windowMs, pausedUntil);
      if (at - now > maxWaitMs) return Promise.reject(new HevyBusyError(`presupuesto de hevy agotado durante ${at - now} ms`));
      slots[next] = at;
      next = (next + 1) % requests;
      return at > now ? clock.sleep(at - now) : Promise.resolve();
    },
    pause(ms) {
      pausedUntil = Math.max(pausedUntil, clock.now() + ms);
    },
  };
}

export const hevyBudget = createRequestBudget(HEVY_BUDGET);

export interface HevyCallOptions {
  budget?: RequestBudget;
  maxWaitMs?: number;
}

// toda petición a hevy pasa por aquí: turno del presupuesto, timeout y error ante 429/5xx. solo un 429 de la api
// en una llamada de fondo pausa el presupuesto una ventana entera (sin Retry-After ni cuerpo; el trabajo reintenta
// en su siguiente tick): ni el endpoint de tokens ni una llamada interactiva (con maxWaitMs: la dispara un titular,
// p.ej. el callback) pueden parar a todos
async function send(url: string, init: RequestInit, { budget = hevyBudget, maxWaitMs }: HevyCallOptions): Promise<Response> {
  await budget.take(maxWaitMs);
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(HEVY_REQUEST_TIMEOUT_MS) });
  if (res.status === HTTP.tooMany && maxWaitMs === undefined && url.startsWith(HEVY_API_URL)) budget.pause(HEVY_BUDGET.windowMs);
  if (res.status === HTTP.tooMany || res.status >= HTTP.serverError) throw new HevyHttpError(res.status);
  return res;
}

export interface HevyTokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user_id?: string;
  username?: string;
}

const isTokens = (body: Partial<HevyTokens> | null): body is HevyTokens =>
  typeof body?.access_token === 'string' && typeof body.refresh_token === 'string' && typeof body.expires_in === 'number';

// POST /api/token de hevy (form, cliente confidencial): authorization_code (con su redirect_uri, rfc 6749 §4.1.3:
// la doc de hevy no lo pide ni lo prohíbe) o refresh_token. los refresh tokens rotan y valen una vez: el llamador
// guarda el nuevo antes de usar el access token
export async function requestHevyTokens(grant: Record<string, string>, options: HevyCallOptions = {}): Promise<HevyTokens> {
  const client = config.hevy;
  if (!client) throw new Error('hevy sin configurar');
  const res = await send(
    HEVY_TOKEN_URL,
    {
      method: 'POST',
      headers: { 'content-type': FORM_TYPE, accept: JSON_TYPE },
      body: new URLSearchParams({
        ...grant,
        ...(grant.grant_type === AUTHORIZATION_CODE ? { redirect_uri: client.redirectUri } : {}),
        client_id: client.clientId,
        client_secret: client.clientSecret,
      }),
    },
    options,
  );
  const body = (await res.json().catch(() => null)) as (Partial<HevyTokens> & { error?: string }) | null;
  if (body?.error === INVALID_GRANT) throw new HevyInvalidGrantError();
  if (!res.ok) throw new HevyConfigError(`el endpoint de tokens de hevy respondió ${res.status} (${String(body?.error ?? 'sin error')})`);
  if (!isTokens(body)) throw new HevyShapeError('respuesta de tokens desconocida');
  return body;
}

export interface HevyAuth {
  token(): Promise<string>;
  /** el token dio 401: otro válido, o lanza si la conexión ya no sirve */
  renew(rejected: string): Promise<string>;
}

export type HevyApi = ReturnType<typeof createHevyApi>;

export function createHevyApi(auth: HevyAuth, options: HevyCallOptions = {}) {
  // 404 → null; un 401 renueva el token una vez y, si persiste, lanza
  async function get<T>(path: string, query: Record<string, string | number> = {}): Promise<T | null> {
    const params = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]));
    const url = `${HEVY_API_URL}${path.slice(API_PATH_PREFIX.length)}${params.size ? `?${params}` : ''}`;
    const call = (token: string) => send(url, { headers: { authorization: `${BEARER}${token}`, accept: JSON_TYPE } }, options);
    const token = await auth.token();
    let res = await call(token);
    if (res.status === HTTP.unauthorized) res = await call(await auth.renew(token));
    if (res.status === HTTP.notFound) return null;
    if (!res.ok) throw new HevyHttpError(res.status);
    return (await res.json()) as T;
  }

  // sobre de un listado → { page, pageCount, items }; una página fuera de rango (404) es una página vacía
  async function page<P extends PagedPath>(path: P, n: number, extra: Record<string, string> = {}): Promise<HevyPage<Item<P>>> {
    const size = path === '/v1/exercise_templates' ? HEVY_TEMPLATE_PAGE_SIZE : HEVY_PAGE_SIZE;
    const body = await get<Record<string, unknown>>(path, { page: n, pageSize: size, ...extra });
    if (!body) return { page: n, pageCount: 0, items: [] };
    const items = body[PAGED[path]];
    const pageCount = body.page_count;
    if (!Array.isArray(items) || !Number.isInteger(pageCount) || (pageCount as number) < 0) throw new HevyShapeError(`sobre desconocido en ${path}`);
    return { page: n, pageCount: Math.min(pageCount as number, HEVY_MAX_PAGE_COUNT), items: items as Item<P>[] };
  }

  return {
    userInfo: async (): Promise<HevyUserInfo | null> => (await get<Ok<'/v1/user/info'>>('/v1/user/info'))?.data ?? null,
    workout: (id: string) => get<HevyWorkout>(`/v1/workouts/${encodeURIComponent(id)}`),
    workouts: (n: number) => page('/v1/workouts', n),
    workoutEvents: (since: Date, n: number) => page('/v1/workouts/events', n, { since: since.toISOString() }),
    routines: (n: number) => page('/v1/routines', n),
    exerciseTemplate: (id: string) => get<HevyTemplate>(`/v1/exercise_templates/${encodeURIComponent(id)}`),
    exerciseTemplates: (n: number) => page('/v1/exercise_templates', n),
    bodyMeasurements: (n: number) => page('/v1/body_measurements', n),
  };
}
