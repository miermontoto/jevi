// sync de hevy por titular, nunca dos a la vez para la misma conexión. al conectar, backfill priorizado: entrenos y
// pesos de las 12 semanas recientes, rutinas y las plantillas que referencien; después, en cada sondeo, el resto del
// historial por páginas. el sondeo pide eventos desde watermark − 10 min y los aplica con last write wins y lápidas;
// el webhook trae un entreno concreto. cada página o lote entra entero en una transacción que comprueba el enlace,
// y una forma desconocida aborta sin aplicar nada (fail closed): el watermark no avanza y el siguiente tick reintenta
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { createLogger, runJob, type JobContext } from '@platform/observability';
import { DEFAULT_TIMEZONE } from '@jevi/contracts';
import {
  applyHevyWorkouts,
  findHevyConnectionByHevyUser,
  getHevyConnection,
  hasHevyWorkout,
  HevyUnlinkedError,
  listDueHevyConnections,
  missingHevyTemplateIds,
  replaceHevyRoutines,
  setHevyStatus,
  setHevySyncState,
  touchHevyActivity,
  upsertHevyTemplates,
  upsertHevyWeights,
  type HevySyncState,
  type HevyWorkoutRow,
} from '../../queries/hevy.js';
import type { HevyConnection } from '../../db/schema.js';
import { getUser } from '../../queries/users.js';
import {
  HEVY_BACKFILL_PRIORITY_MS,
  HEVY_EVENTS_OVERLAP_MS,
  HEVY_LAZY_PAGES_PER_SYNC,
  HEVY_POLL,
  HEVY_TEMPLATE_LIST_THRESHOLD,
  HEVY_WEBHOOK_DEDUPE_MS,
  HTTP_STATUS,
} from '../../constants.js';
import { HevyConfigError, HevyHttpError, HevyInvalidGrantError, HevyShapeError, type HevyApi, type HevyPage } from './client.js';
import { hevyApiFor, hevyAvailable, HevyNotConnectedError } from './tokens.js';

const log = createLogger('hevy');

// ---------- formas que jevi usa (el resto viaja tal cual en payload_json) ----------
const isoDate = z.string().refine((value) => !Number.isNaN(Date.parse(value)));
const exerciseRef = z.object({ title: z.string().nullish(), exercise_template_id: z.string() }).passthrough();
const workoutSchema = z
  .object({ id: z.string().min(1), title: z.string(), start_time: isoDate, end_time: isoDate, updated_at: isoDate, created_at: isoDate.optional(), exercises: z.array(exerciseRef) })
  .passthrough();
const eventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('updated'), workout: workoutSchema }),
  z.object({ type: z.literal('deleted'), id: z.string().min(1), deleted_at: isoDate.nullish() }),
]);
const routineSchema = z.object({ id: z.string().min(1), title: z.string(), updated_at: isoDate.nullish(), exercises: z.array(exerciseRef) }).passthrough();
const templateSchema = z
  .object({ id: z.string().min(1), title: z.string(), type: z.string(), primary_muscle_group: z.string(), secondary_muscle_groups: z.array(z.string()), equipment: z.string().nullish(), is_custom: z.boolean() })
  .passthrough();
const measurementSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), weight_kg: z.number().nullish(), fat_percent: z.number().nullish() }).passthrough();

type Workout = z.infer<typeof workoutSchema>;
type Measurement = z.infer<typeof measurementSchema>;

function parseAll<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, items: unknown[], what: string): T[] {
  const parsed = z.array(schema).safeParse(items);
  if (!parsed.success) throw new HevyShapeError(`${what} con una forma desconocida: ${parsed.error.issues[0]?.path.join('.') ?? '?'}`);
  return parsed.data;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

const workoutRow = (workout: Workout): HevyWorkoutRow => {
  const payloadJson = JSON.stringify(workout);
  return {
    id: workout.id,
    title: workout.title,
    startTime: new Date(workout.start_time),
    endTime: new Date(workout.end_time),
    updatedAt: new Date(workout.updated_at),
    payloadJson,
    inputHash: sha256(payloadJson),
  };
};

// ---------- una pasada de sync ----------
interface SyncRun {
  userId: number;
  hevyUserId: string;
  api: HevyApi;
  timeZone: string;
  startedAt: Date;
}

// un listado paginado: cómo pedir una página, validarla, aplicarla (con el cursor que toca) y fecharla
interface Pager<T> {
  fetch(page: number): Promise<HevyPage<unknown>>;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  what: string;
  apply(items: T[], next: number | null): void;
  age(item: T): number;
}

// páginas desde `page` hasta la última o hasta que `stop` lo diga (con la fecha más vieja vista y cuántas lleva);
// devuelve la siguiente página pendiente, null si se acabó
async function pageThrough<T>(pager: Pager<T>, page: number, stop: (oldest: number, fetched: number) => boolean, fetched = 1): Promise<number | null> {
  const { items, pageCount } = await pager.fetch(page);
  const parsed = parseAll(pager.schema, items, pager.what);
  const next = page < pageCount ? page + 1 : null;
  pager.apply(parsed, next);
  return next === null || stop(Math.min(...parsed.map(pager.age)), fetched) ? next : pageThrough(pager, next, stop, fetched + 1);
}

async function collectPages<T>(fetch: (page: number) => Promise<HevyPage<unknown>>, schema: z.ZodType<T, z.ZodTypeDef, unknown>, what: string, page = 1, acc: T[] = []): Promise<T[]> {
  const { items, pageCount } = await fetch(page);
  const all = [...acc, ...parseAll(schema, items, what)];
  return page < pageCount ? collectPages(fetch, schema, what, page + 1, all) : all;
}

// /v1/workouts va por created_at desc: pasada la frontera por created_at, lo que queda es aún más viejo
const workoutPager = (run: SyncRun): Pager<Workout> => ({
  fetch: (page) => run.api.workouts(page),
  schema: workoutSchema,
  what: 'entrenos',
  apply: (workouts, next) => applyHevyWorkouts(run.userId, run.hevyUserId, { upserts: workouts.map(workoutRow), tombstones: [], timeZone: run.timeZone, state: { workoutsPage: next } }),
  age: (workout) => Date.parse(workout.created_at ?? workout.start_time),
});

// los pesos de body_measurements (fecha local de hevy); `cursor` decide si la página mueve el backfill perezoso
const measurementPager = (run: SyncRun, cursor: boolean): Pager<Measurement> => ({
  fetch: (page) => run.api.bodyMeasurements(page),
  schema: measurementSchema,
  what: 'medidas',
  apply: (measurements, next) =>
    upsertHevyWeights(
      run.userId,
      run.hevyUserId,
      measurements.flatMap((m) => (typeof m.weight_kg === 'number' ? [{ localDate: m.date, kg: m.weight_kg, fatPct: m.fat_percent ?? null }] : [])),
      cursor ? { measurementsPage: next } : undefined,
    ),
  age: (measurement) => Date.parse(measurement.date),
});

async function syncRoutines(run: SyncRun): Promise<void> {
  const routines = await collectPages((page) => run.api.routines(page), routineSchema, 'rutinas');
  replaceHevyRoutines(
    run.userId,
    run.hevyUserId,
    routines.map((routine) => ({ id: routine.id, title: routine.title, updatedAt: routine.updated_at ? new Date(routine.updated_at) : null, payloadJson: JSON.stringify(routine) })),
  );
}

// solo las plantillas que referencian entrenos y rutinas: una a una si son pocas, del listado si son muchas
async function fillTemplates(run: SyncRun, since: Date | null): Promise<void> {
  const missing = missingHevyTemplateIds(run.userId, since);
  if (!missing.length) return;
  const wanted = new Set(missing);
  const found =
    missing.length > HEVY_TEMPLATE_LIST_THRESHOLD
      ? await collectPages((page) => run.api.exerciseTemplates(page), templateSchema, 'plantillas')
      : parseAll(templateSchema, (await Promise.all(missing.map((id) => run.api.exerciseTemplate(id)))).filter((t) => t !== null), 'plantillas');
  upsertHevyTemplates(
    run.userId,
    run.hevyUserId,
    found
      .filter((template) => wanted.has(template.id))
      .map((t) => ({
        id: t.id,
        title: t.title,
        type: t.type,
        primaryMuscleGroup: t.primary_muscle_group,
        secondaryMuscleGroups: t.secondary_muscle_groups,
        equipment: t.equipment ?? null,
        isCustom: t.is_custom,
      })),
  );
}

// todos los eventos desde el watermark (con solape) en un solo lote atómico que mueve el watermark
async function pollEvents(run: SyncRun, watermark: Date): Promise<void> {
  const since = new Date(watermark.getTime() - HEVY_EVENTS_OVERLAP_MS);
  const events = await collectPages((page) => run.api.workoutEvents(since, page), eventSchema, 'eventos');
  applyHevyWorkouts(run.userId, run.hevyUserId, {
    upserts: events.flatMap((event) => (event.type === 'updated' ? [workoutRow(event.workout)] : [])),
    tombstones: events.flatMap((event) => (event.type === 'deleted' ? [{ id: event.id, deletedAt: event.deleted_at ? new Date(event.deleted_at) : run.startedAt }] : [])),
    timeZone: run.timeZone,
    state: { eventsWatermark: run.startedAt },
  });
}

// una pasada sobre la conexión activa del titular (nada si no la hay). un 401 que sobrevive al refresh rompe ese
// enlace, y solo ese: si entretanto el titular se re-enlazó, el nuevo sigue intacto
async function withRun(userId: number, task: (run: SyncRun, conn: HevyConnection) => Promise<void>): Promise<void> {
  const conn = getHevyConnection(userId);
  if (conn?.status !== 'active') return;
  const run: SyncRun = {
    userId,
    hevyUserId: conn.hevyUserId,
    api: hevyApiFor(userId, conn.hevyUserId),
    timeZone: getUser(userId)?.timezone ?? DEFAULT_TIMEZONE,
    startedAt: new Date(),
  };
  try {
    await task(run, conn);
  } catch (err) {
    if (!(err instanceof HevyHttpError && err.status === HTTP_STATUS.unauthorized)) throw err;
    setHevyStatus(userId, conn.hevyUserId, 'broken');
    log.warn(`hevy rechaza los tokens del titular ${userId}: conexión rota hasta reconectar`);
  }
}

/** una pasada completa: backfill prioritario si falta, si no sondeo de eventos; y en ambos casos rutinas, pesos
 * recientes, un tramo del backfill perezoso y las plantillas que falten */
export const syncHevy = (userId: number): Promise<void> =>
  withRun(userId, async (run, conn) => {
    const lazy = (_oldest: number, fetched: number) => fetched >= HEVY_LAZY_PAGES_PER_SYNC;
    const state: HevySyncState = {};
    if (!conn.eventsWatermark) {
      const cutoff = run.startedAt.getTime() - HEVY_BACKFILL_PRIORITY_MS;
      const recent = (oldest: number) => oldest < cutoff;
      await pageThrough(workoutPager(run), conn.workoutsPage ?? 1, recent);
      await pageThrough(measurementPager(run, true), conn.measurementsPage ?? 1, recent);
      state.eventsWatermark = run.startedAt;
    } else {
      await pollEvents(run, conn.eventsWatermark);
      await pageThrough(measurementPager(run, false), 1, () => true);
      if (conn.workoutsPage) await pageThrough(workoutPager(run), conn.workoutsPage, lazy);
      if (conn.measurementsPage) await pageThrough(measurementPager(run, true), conn.measurementsPage, lazy);
    }
    await syncRoutines(run);
    await fillTemplates(run, conn.eventsWatermark ? conn.lastSyncAt : null);
    setHevySyncState(userId, run.hevyUserId, { ...state, lastSyncAt: new Date() });
  });

/** un entreno concreto (webhook workout.created); sin backfill hecho, ya lo traerá él. created es alta: si ya está
 * (una entrega repetida, o lo trajo la sync), no se vuelve a pedir; las ediciones llegan por los eventos */
export const syncHevyWorkout = (userId: number, workoutId: string): Promise<void> =>
  withRun(userId, async (run, conn) => {
    if (!conn.eventsWatermark || hasHevyWorkout(userId, workoutId)) return;
    const workout = await run.api.workout(workoutId);
    if (!workout) return;
    applyHevyWorkouts(userId, run.hevyUserId, { upserts: parseAll(workoutSchema, [workout], 'entreno').map(workoutRow), tombstones: [], timeZone: run.timeZone });
    await fillTemplates(run, run.startedAt);
  });

// ---------- cola por titular ----------
const chains = new Map<number, Promise<void>>();
const queued = new Set<string>();

// errores esperados: conexión rota o desconectada a mitad, nada que reintentar; el resto se relanza
async function settle(task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (err) {
    if (err instanceof HevyInvalidGrantError || err instanceof HevyUnlinkedError || err instanceof HevyNotConnectedError) return;
    throw err;
  }
}

// `task` corre detrás de lo que el titular ya tenga en marcha
function serialized(userId: number, task: () => Promise<void>): Promise<void> {
  const run = (chains.get(userId) ?? Promise.resolve()).then(task);
  const tail = run.catch(() => undefined);
  chains.set(userId, tail);
  void tail.then(() => chains.get(userId) === tail && chains.delete(userId));
  return run;
}

/** encola una sync de fondo con su propia traza; `key` descarta la repetida que aún espera turno */
export function enqueueHevySync(userId: number, key: string, task: () => Promise<void> = () => syncHevy(userId)): boolean {
  const id = `${userId}:${key}`;
  if (queued.has(id)) return false;
  queued.add(id);
  void serialized(userId, () =>
    runJob(
      `hevy sync ${key.split(':')[0]}`,
      () => {
        queued.delete(id);
        return settle(task);
      },
      { attrs: { 'user.id': userId } },
    ).then(() => undefined),
  );
  return true;
}

/** se resuelve cuando no queda ninguna sync en cola ni en marcha (tests, apagado) */
export async function hevySyncIdle(): Promise<void> {
  while (chains.size) await Promise.all(chains.values());
}

/** tick del sondeo: cada conexión vencida, una tras otra. un error de configuración (cliente o secreto rechazados)
 * sería el mismo para todas: corta el tick sin tocar ninguna conexión */
export async function pollHevy(job: JobContext): Promise<void> {
  if (!hevyAvailable()) return;
  const due = listDueHevyConnections(Date.now(), HEVY_POLL);
  job.span.setAttribute('hevy.due', due.length);
  for (const userId of due) {
    try {
      await serialized(userId, () => settle(() => syncHevy(userId)));
    } catch (err) {
      job.fail(err);
      log.error(`sync de hevy del titular ${userId} fallida:`, err);
      if (err instanceof HevyConfigError) return;
    }
  }
}

// ---------- webhook ----------
// entregas vistas en la última hora (hevy reintenta a 1, 5 y 15 min); el Map guarda el orden de llegada
const deliveries = new Map<string, number>();

export type HevyWebhookOutcome = 'queued' | 'duplicate' | 'unknown_user';

/** workout.created: deduplica, anota actividad y encola el entreno; no espera a hevy */
export function receiveHevyWorkout(hevyUserId: string, workoutId: string): HevyWebhookOutcome {
  const now = Date.now();
  for (const [key, expires] of deliveries) {
    if (expires > now) break;
    deliveries.delete(key);
  }
  const key = `${hevyUserId}:${workoutId}`;
  if (deliveries.has(key)) return 'duplicate';
  const conn = findHevyConnectionByHevyUser(hevyUserId);
  if (!conn) return 'unknown_user';
  deliveries.set(key, now + HEVY_WEBHOOK_DEDUPE_MS);
  touchHevyActivity(conn.userId, new Date(now), HEVY_POLL.touchMs);
  enqueueHevySync(conn.userId, `workout:${workoutId}`, () => syncHevyWorkout(conn.userId, workoutId));
  return 'queued';
}
