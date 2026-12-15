// sync de hevy por titular, nunca dos a la vez para la misma conexión. al conectar, backfill priorizado: entrenos y
// pesos de las 12 semanas recientes, rutinas y las plantillas que referencien; después, en cada sondeo, el resto del
// historial por páginas. el sondeo pide eventos desde watermark − 10 min y los aplica con last write wins y lápidas;
// el webhook trae un entreno concreto. cada página o lote entra entero en una transacción que comprueba el enlace,
// y una forma desconocida aborta sin aplicar nada (fail closed): el watermark no avanza y el siguiente tick reintenta.
// ningún recorrido se fía del page_count de hevy: tope por listado y por pasada, y una página vacía es el final
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { createLogger, runJob, type JobContext } from '@platform/observability';
import { DEFAULT_TIMEZONE, HEALTH_DATA_CONSENT } from '@jevi/contracts';
import { consentInForce } from '../../queries/consents.js';
import {
  applyHevyWorkouts,
  findHevyConnectionByHevyUser,
  getHevyConnection,
  hasHevyWorkout,
  HevyUnlinkedError,
  listDueHevyConnections,
  missingHevyTemplateIds,
  saveHevyRoutines,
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
  HEVY_LIST_MAX_PAGES,
  HEVY_PAGES_PER_RUN,
  HEVY_POLL,
  HEVY_ROUTINES_REFRESH_MS,
  HEVY_TEMPLATE_LIST_THRESHOLD,
  HEVY_WEBHOOK_DEDUPE_MS,
  HTTP_STATUS,
} from '../../constants.js';
import { HevyConfigError, HevyHttpError, HevyInvalidGrantError, HevyShapeError, type HevyApi, type HevyPage } from './client.js';
import { hevyApiFor, hevyAvailable, HevyNotConnectedError } from './tokens.js';
import { refreshCodeRoutineProposals } from '../routines.js';
import { scheduleWorkoutEvaluation } from '../agent/workout.js';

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
  // páginas que aún puede pedir esta pasada, entre todos los listados
  pagesLeft: number;
}

// un listado paginado de hevy y la forma de sus elementos
interface Listing<T> {
  fetch(page: number): Promise<HevyPage<unknown>>;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  what: string;
}

// un listado que se aplica página a página con su cursor (backfill), y la fecha de cada elemento
interface Pager<T> extends Listing<T> {
  apply(items: T[], next: number | null): void;
  age(item: T): number;
}

// recorre un listado desde `page`, a lo sumo `max` páginas y las que le queden a la pasada: valida cada una y se la
// da a `take` con la siguiente pendiente, y sigue mientras `take` quiera. una página vacía es el final (un
// page_count inflado no hace iterar). devuelve la siguiente pendiente, null si el listado se acabó
async function walk<T>(run: SyncRun, listing: Listing<T>, page: number, max: number, take: (items: T[], next: number | null) => boolean): Promise<number | null> {
  if (max <= 0 || run.pagesLeft <= 0) return page;
  run.pagesLeft -= 1;
  const { items, pageCount } = await listing.fetch(page);
  const parsed = parseAll(listing.schema, items, listing.what);
  const next = parsed.length && page < pageCount ? page + 1 : null;
  return take(parsed, next) && next !== null ? walk(run, listing, next, max - 1, take) : next;
}

// las páginas de un listado juntas, para aplicarlas de una vez; `next` queda pendiente si no cupo entero
async function collect<T>(run: SyncRun, listing: Listing<T>, page: number, max: number): Promise<{ items: T[]; next: number | null }> {
  const items: T[] = [];
  const next = await walk(run, listing, page, max, (batch) => {
    items.push(...batch);
    return true;
  });
  return { items, next };
}

// backfill página a página (cada una atómica con su cursor); con `cutoff`, para en la primera página que ya traiga
// algo anterior: lo que queda es aún más viejo y va al backfill perezoso
const backfill = <T>(run: SyncRun, pager: Pager<T>, page: number, max: number, cutoff = Number.NEGATIVE_INFINITY) =>
  walk(run, pager, page, max, (items, next) => {
    pager.apply(items, next);
    return !items.some((item) => pager.age(item) < cutoff);
  });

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

// las rutinas no tienen feed de cambios: se releen cada HEVY_ROUTINES_REFRESH_MS (y al conectar)
async function syncRoutines(run: SyncRun, syncedAt: Date | null): Promise<void> {
  if ((syncedAt && run.startedAt.getTime() - syncedAt.getTime() < HEVY_ROUTINES_REFRESH_MS) || run.pagesLeft <= 0) return;
  const { items, next } = await collect(run, { fetch: (page) => run.api.routines(page), schema: routineSchema, what: 'rutinas' }, 1, HEVY_LIST_MAX_PAGES);
  saveHevyRoutines(run.userId, run.hevyUserId, {
    routines: items.map((routine) => ({ id: routine.id, title: routine.title, updatedAt: routine.updated_at ? new Date(routine.updated_at) : null, payloadJson: JSON.stringify(routine) })),
    complete: next === null,
    syncedAt: run.startedAt,
  });
}

// solo las plantillas que referencian entrenos y rutinas: una a una si son pocas, del listado si son muchas
async function fillTemplates(run: SyncRun, since: Date | null): Promise<void> {
  const missing = missingHevyTemplateIds(run.userId, since);
  if (!missing.length) return;
  const wanted = new Set(missing);
  const found =
    missing.length > HEVY_TEMPLATE_LIST_THRESHOLD
      ? (await collect(run, { fetch: (page) => run.api.exerciseTemplates(page), schema: templateSchema, what: 'plantillas' }, 1, HEVY_LIST_MAX_PAGES)).items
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

// eventos desde el watermark (con solape) en un lote atómico con su cursor. lo que no quepa en una pasada sigue en
// las siguientes por páginas con el mismo since (el feed va del más nuevo al más viejo: lo que llega empuja lo
// anterior hacia atrás, se relee pero no se salta) sin mover el watermark; al acabar, pasa al inicio del recorrido
async function pollEvents(run: SyncRun, conn: HevyConnection, watermark: Date): Promise<void> {
  const since = new Date(watermark.getTime() - HEVY_EVENTS_OVERLAP_MS);
  const walkAt = conn.eventsWalkAt ?? run.startedAt;
  const listing: Listing<z.infer<typeof eventSchema>> = { fetch: (page) => run.api.workoutEvents(since, page), schema: eventSchema, what: 'eventos' };
  const { items: events, next } = await collect(run, listing, conn.eventsPage ?? 1, HEVY_LIST_MAX_PAGES);
  applyHevyWorkouts(run.userId, run.hevyUserId, {
    upserts: events.flatMap((event) => (event.type === 'updated' ? [workoutRow(event.workout)] : [])),
    tombstones: events.flatMap((event) => (event.type === 'deleted' ? [{ id: event.id, deletedAt: event.deleted_at ? new Date(event.deleted_at) : run.startedAt }] : [])),
    timeZone: run.timeZone,
    state: next === null ? { eventsWatermark: walkAt, eventsPage: null, eventsWalkAt: null } : { eventsPage: next, eventsWalkAt: walkAt },
  });
}

// una pasada sobre la conexión activa del titular, solo con los términos y su consentimiento de salud vigentes (nada si no).
// un 401 que sobrevive al refresh rompe ese enlace, y solo ese: si entretanto el titular se re-enlazó, el nuevo
// sigue intacto
async function withRun(userId: number, task: (run: SyncRun, conn: HevyConnection) => Promise<void>): Promise<void> {
  const conn = getHevyConnection(userId);
  if (conn?.status !== 'active' || !consentInForce(userId, HEALTH_DATA_CONSENT)) return;
  const run: SyncRun = {
    userId,
    hevyUserId: conn.hevyUserId,
    api: hevyApiFor(userId, conn.hevyUserId),
    timeZone: getUser(userId)?.timezone ?? DEFAULT_TIMEZONE,
    startedAt: new Date(),
    pagesLeft: HEVY_PAGES_PER_RUN,
  };
  try {
    await task(run, conn);
  } catch (err) {
    if (!(err instanceof HevyHttpError && err.status === HTTP_STATUS.unauthorized)) throw err;
    setHevyStatus(userId, conn.hevyUserId, 'broken');
    log.warn(`hevy rechaza los tokens del titular ${userId}: conexión rota hasta reconectar`);
  }
}

/** una pasada: backfill prioritario si falta, si no eventos, pesos recientes y un tramo del backfill perezoso; y
 * en ambos casos rutinas (si tocan), las plantillas que falten y las propuestas de doble progresión. los cursores que devuelve cada recorrido se guardan
 * al final también: un recorrido sin página por el tope de la pasada deja su cursor intacto, no a null */
export const syncHevy = (userId: number): Promise<void> =>
  withRun(userId, async (run, conn) => {
    const state: HevySyncState = {};
    if (!conn.eventsWatermark) {
      const cutoff = run.startedAt.getTime() - HEVY_BACKFILL_PRIORITY_MS;
      state.workoutsPage = await backfill(run, workoutPager(run), conn.workoutsPage ?? 1, HEVY_PAGES_PER_RUN, cutoff);
      state.measurementsPage = await backfill(run, measurementPager(run, true), conn.measurementsPage ?? 1, HEVY_PAGES_PER_RUN, cutoff);
      state.eventsWatermark = run.startedAt;
    } else {
      await pollEvents(run, conn, conn.eventsWatermark);
      await backfill(run, measurementPager(run, false), 1, 1);
      if (conn.workoutsPage) state.workoutsPage = await backfill(run, workoutPager(run), conn.workoutsPage, HEVY_LAZY_PAGES_PER_SYNC);
      if (conn.measurementsPage) state.measurementsPage = await backfill(run, measurementPager(run, true), conn.measurementsPage, HEVY_LAZY_PAGES_PER_SYNC);
    }
    await syncRoutines(run, conn.routinesSyncedAt);
    await fillTemplates(run, conn.eventsWatermark ? conn.lastSyncAt : null);
    setHevySyncState(userId, run.hevyUserId, { ...state, lastSyncAt: new Date() });
    refreshCodeRoutineProposals(userId, run.hevyUserId, run.timeZone, Date.now());
    scheduleWorkoutEvaluation(userId, run.startedAt, Date.now());
  });

/** un entreno concreto (webhook workout.created); sin backfill hecho, ya lo traerá él. created es alta: si ya está
 * (una entrega repetida, o lo trajo la sync), no se vuelve a pedir; las ediciones llegan por los eventos. tras cada
 * pasada, la evaluación fija del entreno nuevo (si la pidió) */
export const syncHevyWorkout = (userId: number, workoutId: string): Promise<void> =>
  withRun(userId, async (run, conn) => {
    if (!conn.eventsWatermark || hasHevyWorkout(userId, workoutId)) return;
    const workout = await run.api.workout(workoutId);
    if (!workout) return;
    applyHevyWorkouts(userId, run.hevyUserId, { upserts: parseAll(workoutSchema, [workout], 'entreno').map(workoutRow), tombstones: [], timeZone: run.timeZone });
    await fillTemplates(run, run.startedAt);
    refreshCodeRoutineProposals(userId, run.hevyUserId, run.timeZone, Date.now());
    scheduleWorkoutEvaluation(userId, run.startedAt, Date.now());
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

export type HevyWebhookOutcome = 'queued' | 'duplicate' | 'unknown_user' | 'no_consent';

/** workout.created: deduplica, anota actividad y encola el entreno (sin consentimiento vigente, nada); no espera a hevy */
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
  if (!consentInForce(conn.userId, HEALTH_DATA_CONSENT)) return 'no_consent';
  deliveries.set(key, now + HEVY_WEBHOOK_DEDUPE_MS);
  touchHevyActivity(conn.userId, new Date(now), HEVY_POLL.touchMs);
  enqueueHevySync(conn.userId, `workout:${workoutId}`, () => syncHevyWorkout(conn.userId, workoutId));
  return 'queued';
}
