// cliente tipado de la api de hevy: un presupuesto global de peticiones con backoff de ventana ante 429/5xx, el
// endpoint de tokens oauth y el adaptador que lleva los sobres dispares de cada endpoint ({workouts}, {events},
// {data}, el entreno pelado…) a una forma común. la forma de cada objeto se valida donde se usa (sync, escritura de
// rutinas). la única escritura es el PUT de una rutina, con su propio presupuesto; jevi nunca crea rutinas (sin POST)
import { context, ROOT_CONTEXT } from '@opentelemetry/api';
import { config } from '../../config.js';
import { createRequestBudget, type RequestBudget } from '../../request-budget.js';
import {
  HEVY_API_URL,
  HEVY_BUDGET,
  HEVY_MAX_PAGE_COUNT,
  HEVY_PAGE_SIZE,
  HEVY_REQUEST_TIMEOUT_MS,
  HEVY_ROUTINE_PUT_BUDGET,
  HEVY_TEMPLATE_PAGE_SIZE,
  HEVY_TOKEN_URL,
} from '../../constants.js';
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
const PUT = 'PUT';

export class HevyHttpError extends Error {
  constructor(readonly status: number) {
    super(`hevy respondió ${status}`);
  }
}
// el refresh token ya no vale (revocado o reutilizado): la conexión queda rota hasta reconectar
export class HevyInvalidGrantError extends Error {}
// una respuesta con una forma que jevi no conoce: no se aplica nada (fail closed)
export class HevyShapeError extends Error {}
// el endpoint de tokens rechazó algo que no es el grant (cliente o secreto, petición): es de la configuración de
// jevi, no de la conexión del titular, así que no rompe ninguna; se relanza y queda en el log
export class HevyConfigError extends Error {}

export const hevyBudget = createRequestBudget(HEVY_BUDGET);
// los PUT de rutina, entre todos los titulares (aparte, además del general)
export const hevyRoutinePutBudget = createRequestBudget(HEVY_ROUTINE_PUT_BUDGET.global);

// lo que acepta el PUT de una rutina: la forma de la spec más los campos que jevi no conoce, que viajan tal cual
export type HevyRoutinePut = { routine: NonNullable<Schemas['PutRoutinesRequestBody']['routine']> & Record<string, unknown> };

export interface HevyCallOptions {
  budget?: RequestBudget;
  maxWaitMs?: number;
  // de reserveRoutineWrite: sin ella no sale un PUT de rutina
  routineWrite?: true;
}

// las llamadas de una escritura de rutina: GET, PUT y re-GET
const ROUTINE_WRITE_CALLS = 3;

/** antes del primer GET, lo que necesita una escritura de rutina: su hueco en el presupuesto de PUT y los del general
 *  para el GET, el PUT y el re-GET, que así van seguidos (un reintento por 401 vuelve al general). BudgetBusyError, sin
 *  haber llamado a hevy, si no caben en `maxWaitMs` */
export async function reserveRoutineWrite(maxWaitMs: number): Promise<HevyCallOptions> {
  await hevyRoutinePutBudget.take(0);
  await Promise.all(Array.from({ length: ROUTINE_WRITE_CALLS }, () => hevyBudget.take(maxWaitMs)));
  let reserved = ROUTINE_WRITE_CALLS;
  const budget: RequestBudget = { take: (wait) => (reserved-- > 0 ? Promise.resolve() : hevyBudget.take(wait)), pause: (ms) => hevyBudget.pause(ms) };
  return { budget, maxWaitMs, routineWrite: true };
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
  // un GET (o, con `body`, un PUT json): 404 → null; un 401 renueva el token una vez y, si persiste, lanza (como
  // cualquier otro no-2xx)
  async function request(path: string, query: Record<string, string | number> = {}, body?: unknown): Promise<Response | null> {
    const params = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]));
    const url = `${HEVY_API_URL}${path.slice(API_PATH_PREFIX.length)}${params.size ? `?${params}` : ''}`;
    const write: RequestInit = body === undefined ? {} : { method: PUT, body: JSON.stringify(body) };
    const headers: Record<string, string> = body === undefined ? { accept: JSON_TYPE } : { accept: JSON_TYPE, 'content-type': JSON_TYPE };
    const call = (token: string) => send(url, { ...write, headers: { ...headers, authorization: `${BEARER}${token}` } }, options);
    const token = await auth.token();
    let res = await call(token);
    if (res.status === HTTP.unauthorized) res = await call(await auth.renew(token));
    if (res.status === HTTP.notFound) return null;
    if (!res.ok) throw new HevyHttpError(res.status);
    return res;
  }
  const get = async <T>(path: string, query?: Record<string, string | number>): Promise<T | null> => {
    const res = await request(path, query);
    return res && ((await res.json()) as T);
  };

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
    // la rutina sin validar (la valida quien la escribe); null si ya no existe. el GET y el PUT de una rutina salen sin
    // span ni traceparent, como off.ts: su url lleva la rutina de alguien
    routine: async (id: string): Promise<unknown> => {
      const body = await context.with(ROOT_CONTEXT, () => get<Ok<'/v1/routines/{routineId}'>>(`/v1/routines/${encodeURIComponent(id)}`));
      return body === null ? null : (body.routine ?? {});
    },
    // false si la rutina ya no existe (404); un 400 lanza HevyHttpError. solo con las opciones de reserveRoutineWrite.
    // la respuesta no se lee: lo que vale es el GET que lo verifica
    updateRoutine: async (id: string, body: HevyRoutinePut): Promise<boolean> => {
      if (!options.routineWrite) throw new Error('PUT de rutina sin reserveRoutineWrite');
      const res = await context.with(ROOT_CONTEXT, () => request(`/v1/routines/${encodeURIComponent(id)}`, {}, body));
      await res?.body?.cancel();
      return res !== null;
    },
    exerciseTemplate: (id: string) => get<HevyTemplate>(`/v1/exercise_templates/${encodeURIComponent(id)}`),
    exerciseTemplates: (n: number) => page('/v1/exercise_templates', n),
    bodyMeasurements: (n: number) => page('/v1/body_measurements', n),
  };
}
