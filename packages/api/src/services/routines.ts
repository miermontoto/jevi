// las propuestas de cambio de rutina (j6a) y su escritura en hevy. las de código salen de la doble progresión tras cada
// sync, para todos y sin ia; las del agente, de una propuesta semanal confirmada, solo con la puerta de ia de hevy.
// aplicar, solo cuando el titular lo pide: GET de la rutina; si su updated_at se movió desde la propuesta (o ya no
// está), superseded sin tocarla; si no, PUT del cuerpo entero (routine-body.ts) y un re-GET que comprueba que el cambio
// está y se guarda. sin presupuesto, sin hevy o con un error antes de saber nada, la propuesta sigue como estaba (se
// puede reintentar: si el PUT llegó, el reintento verá la rutina movida). con HEVY_ROUTINE_WRITE apagado (por defecto)
// nada llega a hevy: aplicar responde hevy_write_off. jevi nunca crea rutinas. a los logs solo van códigos, nunca datos
// de la rutina
import { createLogger } from '@platform/observability';
import {
  addDays,
  DEFAULT_TIMEZONE,
  localDate,
  type ProgressionAction,
  type RoutineChange,
  type RoutineChangeProposal,
  type RoutineFailure,
  type RoutineProposalView,
} from '@jevi/contracts';
import { routineProgressions } from '@jevi/metrics';
import { getHevyConnection, getHevyRoutine, HevyUnlinkedError, listHevyRoutines, probeRoutineOwners } from '../queries/hevy.js';
import {
  createAgentRoutineProposal,
  dismissRoutineProposalRow,
  finishRoutineProposal,
  getRoutineProposalForOperator,
  recordRoutineBefore,
  saveRestoredRoutine,
  getRoutineProposal,
  listRoutineProposals,
  saveCodeRoutineProposals,
  type NewRoutineProposal,
  type RoutineOutcome,
} from '../queries/routines.js';
import { getUser } from '../queries/users.js';
import { config } from '../config.js';
import type { SeenProposal } from '../queries/weekly.js';
import type { RoutineProposalRow, WeeklyProposalRow } from '../db/schema.js';
import { WindowLimiter } from '../rate-limit.js';
import { BudgetBusyError } from '../request-budget.js';
import { API_ERRORS, HEVY_INTERACTIVE_WAIT_MS, HEVY_PROBE_TITLE_MARK, HEVY_PUT_KEEPS_ROUTINE_NOTES, HEVY_ROUTINE_WRITE, HEVY_ROUTINE_PUT_BUDGET, HEVY_ROUTINE_URL, HTTP_STATUS, ROUTINE_PROPOSALS, type RoutineApplyError } from '../constants.js';
import { agentAccess } from './agent/access.js';
import { HevyHttpError, HevyInvalidGrantError, reserveRoutineWrite, type HevyApi, type HevyRoutinePut } from './hevy/client.js';
import { exerciseState, ROUTINE_NOTES_KEY, routineChangeIssues, routineDrift, routinePutBody, routinePutShape, writableRoutineSchema, type WritableRoutine } from './hevy/routine-body.js';
import { routineWritesBlocked } from './hevy/spec-drift.js';
import { hevyAccessToken, hevyApiFor, HevyNotConnectedError } from './hevy/tokens.js';
import { loadHistory } from './metrics.js';

const log = createLogger('hevy');
const WEEKLY_BASIS_PREFIX = 'weekly:';
const LOAD_EPSILON_KG = 1e-6;
const REDUCE_ASSISTANCE: ProgressionAction = 'reduce_assistance';
// rutas de una escritura distinta de la enviada que van al log (solo claves, nunca valores)
const DRIFT_PATHS_LOGGED = 20;
const NO_CHANGE: RoutineChange = { weightKg: null, repMin: null, repMax: null, restSeconds: null };
const putLimiter = new WindowLimiter(HEVY_ROUTINE_PUT_BUDGET.perUser.max, HEVY_ROUTINE_PUT_BUDGET.perUser.windowMs);
// las que se están aplicando en este proceso: ni otro clic, ni un descarte, ni la regeneración las tocan
const applying = new Set<number>();
// las rutinas (`titular:rutina`) con una escritura en curso: dos propuestas sobre la misma no se pisan su updated_at
const writingRoutines = new Set<string>();

const writesOn = (): boolean => config.hevyRoutineWrite === HEVY_ROUTINE_WRITE.on;

export type RoutineApplyResult = { proposal: RoutineProposalView } | { error: RoutineApplyError };

export const routineProposalView = (row: RoutineProposalRow): RoutineProposalView => ({
  id: row.id,
  source: row.source,
  status: row.status,
  failure: row.failure,
  routineId: row.routineId,
  routineTitle: row.routineTitle,
  exerciseId: row.exerciseId,
  exerciseTitle: row.exerciseTitle,
  change: row.change,
  before: row.before,
  evidence: row.evidence,
  url: `${HEVY_ROUTINE_URL}${encodeURIComponent(row.routineId)}`,
  updatedAt: row.updatedAt.getTime(),
  appliedAt: row.appliedAt?.getTime() ?? null,
});

/** las de código de la pestaña de entreno: las propuestas y las decididas hace poco */
export const listCodeRoutineProposals = (userId: number, now: number): RoutineProposalView[] =>
  listRoutineProposals(userId, 'code', new Date(now - ROUTINE_PROPOSALS.shownMs)).map(routineProposalView);

/** la copia guardada (de la última sync) de una rutina en la forma que se escribe; null si no está o no se reconoce */
export const storedRoutine = (userId: number, routineId: string): WritableRoutine | null => {
  const stored = getHevyRoutine(userId, routineId);
  return stored && parseRoutine(stored.payloadJson);
};

const parseRoutine = (payloadJson: string): WritableRoutine | null => {
  try {
    const parsed = writableRoutineSchema.safeParse(JSON.parse(payloadJson));
    return parsed.success ? parsed.data : null;
  } catch {
    // corrupto: se salta (el mensaje de JSON.parse cita el texto, que no va al log)
    return null;
  }
};

// lo que pide la rutina ya cubre el cambio (el titular lo subió a mano): nada que proponer
const alreadyAsked = (before: RoutineChange, change: RoutineChange, action: ProgressionAction): boolean => {
  if (change.repMax !== null) return before.repMax !== null && before.repMax >= change.repMax;
  if (before.weightKg === null || change.weightKg === null) return false;
  return action === REDUCE_ASSISTANCE ? before.weightKg <= change.weightKg + LOAD_EPSILON_KG : before.weightKg >= change.weightKg - LOAD_EPSILON_KG;
};

/** tras una sync: la doble progresión de cada ejercicio con rango de cada rutina guardada, contra los entrenos recientes.
 *  lo que progresa (y la rutina aún no pide) queda propuesto; idempotente por rutina, ejercicio y último entreno */
export function refreshCodeRoutineProposals(userId: number, hevyUserId: string, timeZone: string, now: number): void {
  const today = localDate(now, timeZone);
  const recent = addDays(today, -ROUTINE_PROPOSALS.recentDays);
  const ranges = listHevyRoutines(userId).flatMap((row) => {
    const routine = row.updatedAt ? parseRoutine(row.payloadJson) : null;
    if (!routine) return [];
    return [...new Set(routine.exercises.map((exercise) => exercise.exercise_template_id))].flatMap((templateId) => {
      const before = exerciseState(routine, templateId)!;
      const title = routine.exercises.find((exercise) => exercise.exercise_template_id === templateId)?.title ?? null;
      return before.repMin !== null && before.repMax !== null && before.repMin <= before.repMax
        ? [{ templateId, min: before.repMin, max: before.repMax, hevy_derived: true, row, routine, before, title }]
        : [];
    });
  });
  if (!ranges.length) return saveCodeRoutineProposals(userId, hevyUserId, [], [...applying]);
  const history = loadHistory(userId, timeZone, addDays(today, -ROUTINE_PROPOSALS.historyDays), today);
  const candidates = routineProgressions(history, today, ranges).flatMap(({ range, progression, workoutId, sessions }): NewRoutineProposal[] => {
    const action = progression.action!;
    const change = action === 'add_rep' ? { ...NO_CHANGE, repMax: progression.reps } : { ...NO_CHANGE, weightKg: progression.toKg };
    // lo que no se podría escribir sin tocar más de lo que dice (series en rampa, el ejercicio dos veces) no se propone
    if (sessions.at(-1)!.date < recent || alreadyAsked(range.before, change, action) || routineChangeIssues(range.routine, range.templateId, change).length) return [];
    return [
      {
        routineId: range.row.id,
        routineTitle: range.row.title,
        exerciseId: range.templateId,
        exerciseTitle: range.title ?? progression.title,
        basis: workoutId,
        change,
        before: range.before,
        evidence: { kind: 'progression', action, sessions },
        baseUpdatedAt: range.row.updatedAt,
      },
    ];
  });
  saveCodeRoutineProposals(userId, hevyUserId, candidates, [...applying]);
}

const outcome = (status: RoutineOutcome['status'], failure: RoutineFailure | null = null, routine: WritableRoutine | null = null, verified = false): RoutineOutcome => ({
  status,
  failure,
  routine: routine && { id: routine.id, title: routine.title ?? null, updatedAt: new Date(routine.updated_at), payloadJson: JSON.stringify(routine) },
  verified,
});

/** una escritura de rutina: `fresh`, si el GET sigue en la versión de la que parte; `build`, su cuerpo desde ese GET;
 *  `sending`, justo antes del PUT con el GET tal cual (false lo cancela: la propuesta ya no está) */
export interface RoutineWrite {
  userId: number;
  routineId: string;
  fresh: (routine: WritableRoutine) => boolean;
  build: (routine: WritableRoutine) => { body: HevyRoutinePut } | { failure: RoutineFailure };
  sending?: (current: unknown) => boolean;
}

/** GET, comprobación de la versión, PUT y re-GET que lo verifica (el de aplicar y el de restore-routine). lanza solo si
 *  no se sabe nada (nada cambió o el reintento lo verá) */
export async function writeRoutine(api: HevyApi, { userId, routineId, fresh, build, sending }: RoutineWrite): Promise<RoutineOutcome> {
  const current = await api.routine(routineId);
  if (current === null) return outcome('superseded');
  const parsed = writableRoutineSchema.safeParse(current);
  if (!parsed.success) return outcome('failed', 'shape');
  const routine = parsed.data;
  if (!fresh(routine)) return outcome('superseded', null, routine);
  // sin sus notas en el GET, el PUT podría borrarlas
  if (!HEVY_PUT_KEEPS_ROUTINE_NOTES && !(ROUTINE_NOTES_KEY in routine)) return outcome('failed', 'shape', routine);
  const put = build(routine);
  if ('failure' in put) return outcome('failed', put.failure, routine);
  const { body } = put;
  if (sending && !sending(current)) throw new RoutineClosedError();
  // el PUT falló sin saber si llegó: lo dice el re-GET
  let unknown: unknown = null;
  try {
    if (!(await api.updateRoutine(routineId, body))) return outcome('superseded');
  } catch (err) {
    if (err instanceof BudgetBusyError) throw err;
    if (err instanceof HevyHttpError && err.status === HTTP_STATUS.badRequest) return outcome('failed', 'rejected', routine);
    unknown = err;
  }
  let after: unknown;
  try {
    after = await api.routine(routineId);
  } catch {
    if (unknown) throw unknown;
    return outcome('failed', 'unverified');
  }
  const verified = after === null ? null : writableRoutineSchema.safeParse(after);
  const landed = verified?.success ? verified.data : null;
  const drift = landed && routineDrift(body, landed);
  if (drift && !drift.length) return outcome('applied', null, landed, true);
  const moved = landed !== null && landed.updated_at !== routine.updated_at;
  // el PUT falló y la rutina sigue en su versión: no pasó nada
  if (unknown && landed && !moved) throw unknown;
  if (!moved) return outcome('failed', 'not_landed', landed, true);
  log.warn(`la rutina escrita no es la enviada (titular ${userId}): ${drift!.slice(0, DRIFT_PATHS_LOGGED).join(', ')}`);
  return outcome('failed', 'drift', landed, true);
}

// la propuesta dejó de estar propuesta entre el GET y el PUT: el PUT no sale
class RoutineClosedError extends Error {
  override name = 'RoutineClosedError';
}

const errorOf = (err: unknown): RoutineApplyError => {
  if (err instanceof RoutineClosedError) return API_ERRORS.closed;
  if (err instanceof BudgetBusyError) return API_ERRORS.rateLimited;
  if (err instanceof HevyNotConnectedError || err instanceof HevyInvalidGrantError || err instanceof HevyUnlinkedError) return API_ERRORS.hevyDisconnected;
  return API_ERRORS.hevyUnavailable;
};
const codeOf = (err: unknown): string => (err instanceof HevyHttpError ? `http ${err.status}` : err instanceof Error ? (err.name === Error.name ? err.constructor.name : err.name) : typeof err);

/** aplicar en hevy la propuesta en la versión vista (solo a petición del titular) */
export async function applyRoutineProposal(userId: number, seen: SeenProposal): Promise<RoutineApplyResult> {
  const row = getRoutineProposal(userId, seen.id);
  if (!row) return { error: API_ERRORS.notFound };
  const routineKey = `${userId}:${row.routineId}`;
  if (row.status !== 'proposed' || row.updatedAt.getTime() !== seen.updatedAt || applying.has(row.id) || writingRoutines.has(routineKey)) return { error: API_ERRORS.closed };
  if (!writesOn()) return { error: API_ERRORS.writeOff };
  if (routineWritesBlocked()) return { error: API_ERRORS.hevyUnavailable };
  const conn = getHevyConnection(userId);
  if (conn?.status !== 'active') return { error: API_ERRORS.hevyDisconnected };
  if (row.source === 'agent' && !agentAccess(userId).hevy) return { error: API_ERRORS.hevyGate };
  if (!putLimiter.take(String(userId))) return { error: API_ERRORS.rateLimited };
  applying.add(row.id);
  writingRoutines.add(routineKey);
  let done: RoutineOutcome;
  try {
    const options = await reserveRoutineWrite(HEVY_INTERACTIVE_WAIT_MS);
    // el token antes del GET: un refresh no se mete entre el GET y el PUT
    await hevyAccessToken(userId, conn.hevyUserId);
    done = await writeRoutine(hevyApiFor(userId, conn.hevyUserId, options), {
      userId,
      routineId: row.routineId,
      fresh: (routine) => row.baseUpdatedAt !== null && Date.parse(routine.updated_at) === row.baseUpdatedAt.getTime(),
      build: (routine) => routinePutBody(routine, row.exerciseId, row.change),
      // lo que restore-routine volvería a escribir, guardado antes de que salga el PUT
      sending: (current) => recordRoutineBefore(userId, conn.hevyUserId, row.id, JSON.stringify(current)),
    });
    if (!finishRoutineProposal(userId, conn.hevyUserId, seen, done)) return { error: API_ERRORS.closed };
  } catch (err) {
    log.warn(`cambio de rutina sin aplicar (titular ${userId}): ${codeOf(err)}`);
    return { error: errorOf(err) };
  } finally {
    applying.delete(row.id);
    writingRoutines.delete(routineKey);
  }
  // la copia de la rutina se movió: las otras propuestas sobre ella pasan a su versión nueva. lo escrito ya está
  // guardado, así que un fallo aquí no lo deshace ni lo convierte en un error para el titular
  if (done.routine) {
    try {
      refreshCodeRoutineProposals(userId, conn.hevyUserId, getUser(userId)?.timezone ?? DEFAULT_TIMEZONE, Date.now());
    } catch (err) {
      log.warn(`propuestas de rutina sin regenerar tras aplicar (titular ${userId}): ${codeOf(err)}`);
    }
  }
  return { proposal: routineProposalView(getRoutineProposal(userId, row.id)!) };
}

export function dismissRoutineProposal(userId: number, seen: SeenProposal): RoutineApplyResult {
  if (!getRoutineProposal(userId, seen.id)) return { error: API_ERRORS.notFound };
  if (applying.has(seen.id) || !dismissRoutineProposalRow(userId, seen)) return { error: API_ERRORS.closed };
  return { proposal: routineProposalView(getRoutineProposal(userId, seen.id)!) };
}

/** confirmar el cambio de rutina de una revisión semanal (la versión vista): queda confirmado junto con su escritura, que
 *  se aplica ya. con hevy conectado y la puerta de ia de hevy abierta; si no, no cambia nada */
export async function confirmAgentRoutineChange(userId: number, proposal: WeeklyProposalRow, seen: SeenProposal): Promise<{ ok: true } | { error: RoutineApplyError }> {
  if (!writesOn()) return { error: API_ERRORS.writeOff };
  if (routineWritesBlocked()) return { error: API_ERRORS.hevyUnavailable };
  const conn = getHevyConnection(userId);
  if (conn?.status !== 'active') return { error: API_ERRORS.hevyDisconnected };
  if (!agentAccess(userId).hevy) return { error: API_ERRORS.hevyGate };
  const payload = proposal.payload as RoutineChangeProposal;
  const routine = storedRoutine(userId, payload.routineId);
  const row = createAgentRoutineProposal(
    userId,
    conn.hevyUserId,
    seen,
    {
      routineId: payload.routineId,
      routineTitle: payload.routineTitle,
      exerciseId: payload.exerciseId,
      exerciseTitle: payload.exerciseTitle,
      basis: `${WEEKLY_BASIS_PREFIX}${proposal.id}`,
      change: { weightKg: payload.weightKg, repMin: payload.repMin, repMax: payload.repMax, restSeconds: payload.restSeconds ?? null },
      before: (routine && exerciseState(routine, payload.exerciseId)) ?? NO_CHANGE,
      evidence: { kind: 'agent', reason: payload.reason },
      baseUpdatedAt: typeof payload.baseUpdatedAt === 'number' ? new Date(payload.baseUpdatedAt) : null,
    },
    // las de antes de j6a podían cambiar el número de series: eso no se escribe
    typeof payload.sets === 'number' ? 'unsupported' : null,
  );
  if (!row) return { error: API_ERRORS.closed };
  if (row.status !== 'proposed') return { ok: true };
  const applied = await applyRoutineProposal(userId, { id: row.id, updatedAt: row.updatedAt.getTime() });
  return 'error' in applied ? applied : { ok: true };
}

// lo que responde restore-routine: restaurada; sin propuesta, o sin PUT que deshacer; la rutina se movió desde el
// re-GET de ese PUT (o no lo hubo), o ya no existe; sin enlace activo; sin hueco o hevy caído; o un fallo de la escritura
export type RoutineRestore = 'restored' | 'not_found' | 'nothing_to_restore' | 'changed' | 'gone' | 'disconnected' | 'rate_limited' | 'unavailable' | RoutineFailure;

const parsedRoutine = (json: string | null) => {
  const parsed = json === null ? null : writableRoutineSchema.safeParse(JSON.parse(json));
  return parsed?.success ? parsed.data : null;
};

/** operador: vuelve a escribir en hevy la rutina de justo antes del PUT de una propuesta (hevy_before_json) con el mismo
 *  GET → PUT → re-GET que aplicar. si se movió desde lo que dejó ese PUT, `changed` salvo con `force`. la propuesta no
 *  cambia; HEVY_ROUTINE_WRITE no aplica (es para deshacer) */
export async function restoreRoutineProposal(id: number, { force = false } = {}): Promise<RoutineRestore> {
  const row = getRoutineProposalForOperator(id);
  if (!row) return 'not_found';
  if (row.hevyBeforeJson === null) return 'nothing_to_restore';
  const before = parsedRoutine(row.hevyBeforeJson);
  if (!before) return 'shape';
  const conn = getHevyConnection(row.userId);
  if (conn?.status !== 'active') return 'disconnected';
  // updated_at de la rutina tras la escritura de jevi (su re-GET): null si no lo hubo
  const written = parsedRoutine(row.hevyResponseJson);
  try {
    const options = await reserveRoutineWrite(HEVY_INTERACTIVE_WAIT_MS);
    await hevyAccessToken(row.userId, conn.hevyUserId);
    const done = await writeRoutine(hevyApiFor(row.userId, conn.hevyUserId, options), {
      userId: row.userId,
      routineId: row.routineId,
      fresh: (routine) => force || routine.updated_at === written?.updated_at,
      build: () => ({ body: routinePutShape(before) }),
    });
    if (done.routine) saveRestoredRoutine(row.userId, conn.hevyUserId, done.routine);
    if (done.status === 'applied') return 'restored';
    if (done.status === 'superseded') return done.routine ? 'changed' : 'gone';
    return done.failure ?? 'unverified';
  } catch (err) {
    log.warn(`rutina sin restaurar (titular ${row.userId}): ${codeOf(err)}`);
    const error = errorOf(err);
    return error === API_ERRORS.rateLimited ? 'rate_limited' : error === API_ERRORS.hevyDisconnected ? 'disconnected' : 'unavailable';
  }
}

/** la forma de una rutina, solo claves: las de la rutina, si trae sus notas y, por ejercicio, cuántas series y qué
 *  claves tienen él y sus series */
export interface RoutineKeys {
  routine: string[];
  notes: boolean;
  exercises: { sets: number; keys: string[]; setKeys: string[] }[];
}
// lo que responde probe-routine: leída (o escrita, con el re-GET y su deriva); sin enlace que la tenga; ya no existe;
// una forma que jevi no reconoce; sin la marca en el título; hevy rechazó el PUT; sin hueco; hevy caído o sin enlace
export type RoutineProbe =
  | { result: 'read'; before: RoutineKeys }
  | { result: 'written'; before: RoutineKeys; after: RoutineKeys | null; drift: string[] | null }
  | { result: 'not_found' | 'gone' | 'shape' | 'unmarked' | 'rejected' | 'rate_limited' | 'disconnected' | 'unavailable' };

const sortedKeys = (o: object): string[] => Object.keys(o).sort();
const routineKeys = (routine: WritableRoutine): RoutineKeys => ({
  routine: sortedKeys(routine),
  notes: ROUTINE_NOTES_KEY in routine,
  exercises: routine.exercises.map((exercise) => ({ sets: exercise.sets.length, keys: sortedKeys(exercise), setKeys: [...new Set(exercise.sets.flatMap(sortedKeys))].sort() })),
});

/** operador: la forma de una rutina en hevy, para decidir HEVY_PUT_KEEPS_ROUTINE_NOTES con datos. por defecto solo la
 *  lee; con `put`, una escritura idéntica (routinePutShape del GET, sin la guarda de las notas) y su re-GET, solo si su
 *  título lleva HEVY_PROBE_TITLE_MARK. HEVY_ROUTINE_WRITE no aplica */
export async function probeRoutine(routineId: string, { put = false } = {}): Promise<RoutineProbe> {
  const owners = probeRoutineOwners(routineId);
  if (owners.length !== 1) return { result: 'not_found' };
  const { userId, hevyUserId } = owners[0]!;
  try {
    const options = put ? await reserveRoutineWrite(HEVY_INTERACTIVE_WAIT_MS) : { maxWaitMs: HEVY_INTERACTIVE_WAIT_MS };
    await hevyAccessToken(userId, hevyUserId);
    const api = hevyApiFor(userId, hevyUserId, options);
    const current = await api.routine(routineId);
    if (current === null) return { result: 'gone' };
    const parsed = writableRoutineSchema.safeParse(current);
    if (!parsed.success) return { result: 'shape' };
    const before = routineKeys(parsed.data);
    if (!put) return { result: 'read', before };
    if (!parsed.data.title?.includes(HEVY_PROBE_TITLE_MARK)) return { result: 'unmarked' };
    const body = routinePutShape(parsed.data);
    if (!(await api.updateRoutine(routineId, body))) return { result: 'gone' };
    const after = await api.routine(routineId);
    const landed = after === null ? null : writableRoutineSchema.safeParse(after);
    return landed?.success ? { result: 'written', before, after: routineKeys(landed.data), drift: routineDrift(body, landed.data) } : { result: 'written', before, after: null, drift: null };
  } catch (err) {
    log.warn(`sonda de rutina fallida (titular ${userId}): ${codeOf(err)}`);
    if (err instanceof HevyHttpError && err.status === HTTP_STATUS.badRequest) return { result: 'rejected' };
    const error = errorOf(err);
    return { result: error === API_ERRORS.rateLimited ? 'rate_limited' : error === API_ERRORS.hevyDisconnected ? 'disconnected' : 'unavailable' };
  }
}
