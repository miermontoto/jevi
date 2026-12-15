// una rutina de hevy para escribirla (j6a): su forma tolerante (lo desconocido pasa tal cual, lo que jevi usa se valida:
// fail closed), el estado de un ejercicio, el cuerpo del PUT y la comprobación del re-GET.
// el PUT no es el GET devuelto tal cual. según la spec (openapi.d.ts), el GET trae campos que el PUT no admite (de la
// rutina id, created_at y updated_at; del ejercicio index y title; de la serie index) y el PUT admite notes en la rutina,
// que el GET no documenta. el cuerpo sale del GET quitando en cada nivel solo esos campos de solo lectura, con ejercicios
// y series en el orden de su index (el PUT ordena por posición); todo lo demás viaja tal cual, también lo que jevi no
// conoce (notes de la rutina si llega, folder_id, superset_id, campos nuevos). del ejercicio cambian solo el peso y el
// rango de sus series efectivas (normal y fallo; calentamientos y dropsets no) y su descanso. las listas de claves se
// comprueban contra los tipos generados al compilar (keysOf) y contra la spec publicada en el aviso de deriva
import { z } from 'zod';
import { ROUTINE_CHANGE_LIMITS, type RoutineChange, type RoutineFailure } from '@jevi/contracts';
import type { HevyRoutinePut } from './client.js';
import type { components } from './openapi.js';

type Schemas = components['schemas'];
type GetRoutine = Schemas['Routine'];
type GetExercise = NonNullable<GetRoutine['exercises']>[number];
type GetSet = NonNullable<GetExercise['sets']>[number];
type PutRoutine = NonNullable<Schemas['PutRoutinesRequestBody']['routine']>;
type PutExercise = Schemas['PutRoutinesRequestExercise'];
type PutSet = Schemas['PutRoutinesRequestSet'];

type Keys<T> = Extract<keyof T, string>;
// exactamente las claves de T: una que falte o sobre no compila (regenerar openapi.d.ts obliga a revisar la lista)
const keysOf = <T>(keys: Record<Keys<T>, true>): readonly string[] => Object.keys(keys);

// las claves de cada nivel en la spec: el GET de una rutina y el cuerpo de su PUT
export const ROUTINE_SPEC_KEYS = {
  get: {
    routine: keysOf<GetRoutine>({ id: true, title: true, folder_id: true, updated_at: true, created_at: true, exercises: true }),
    exercise: keysOf<GetExercise>({ index: true, title: true, rest_seconds: true, notes: true, exercise_template_id: true, superset_id: true, sets: true }),
    set: keysOf<GetSet>({ index: true, type: true, weight_kg: true, reps: true, rep_range: true, distance_meters: true, duration_seconds: true, custom_metric: true }),
  },
  put: {
    routine: keysOf<PutRoutine>({ title: true, folder_id: true, notes: true, exercises: true }),
    exercise: keysOf<PutExercise>({ exercise_template_id: true, superset_id: true, rest_seconds: true, notes: true, sets: true }),
    set: keysOf<PutSet>({ type: true, weight_kg: true, reps: true, distance_meters: true, duration_seconds: true, custom_metric: true, rep_range: true }),
  },
} as const;
export type RoutineLevel = keyof typeof ROUTINE_SPEC_KEYS.get;
// las notas de la rutina: el PUT las admite y el GET no las documenta
export const ROUTINE_NOTES_KEY: Keys<PutRoutine> = 'notes';
const LEVELS = Object.keys(ROUTINE_SPEC_KEYS.get) as RoutineLevel[];

// lo que el GET trae y el PUT no admite: lo único que el cuerpo quita
export const ROUTINE_READ_ONLY = Object.fromEntries(
  LEVELS.map((level) => [level, new Set(ROUTINE_SPEC_KEYS.get[level].filter((key) => !ROUTINE_SPEC_KEYS.put[level].includes(key)))]),
) as unknown as Readonly<Record<RoutineLevel, ReadonlySet<string>>>;

const WORKING_SET_TYPES: ReadonlySet<string> = new Set(['normal', 'failure']);
const WEIGHT_EPSILON_KG = 0.01;
const LOAD_EPSILON_KG = 1e-6;

const isoDate = z.string().refine((value) => !Number.isNaN(Date.parse(value)));
const num = z.number().finite().nullish();
const setSchema = z.object({ index: num, type: z.string().nullish(), weight_kg: num, reps: num, rep_range: z.object({ start: num, end: num }).passthrough().nullish() }).passthrough();
const exerciseSchema = z.object({ index: num, title: z.string().nullish(), exercise_template_id: z.string().min(1), rest_seconds: num, sets: z.array(setSchema) }).passthrough();
export const writableRoutineSchema = z.object({ id: z.string().min(1), title: z.string().nullish(), updated_at: isoDate, exercises: z.array(exerciseSchema) }).passthrough();

export type WritableRoutine = z.infer<typeof writableRoutineSchema>;
type RoutineSet = z.infer<typeof setSchema>;
type RoutineExercise = z.infer<typeof exerciseSchema>;

// una serie cuenta si su tipo es uno de los efectivos: un tipo desconocido no se toca
const isWorkingSet = (set: RoutineSet): boolean => WORKING_SET_TYPES.has(set.type ?? '');
const occurrences = (routine: WritableRoutine, exerciseId: string): RoutineExercise[] => routine.exercises.filter((e) => e.exercise_template_id === exerciseId);
const numbers = (values: readonly (number | null | undefined)[]): number[] => values.filter((value): value is number => typeof value === 'number');

/** el ejercicio en la rutina (todas sus apariciones): el mayor peso de sus series efectivas, su rango (menor inicio, mayor
 *  final) y el descanso de la primera; null si no está */
export function exerciseState(routine: WritableRoutine, exerciseId: string): RoutineChange | null {
  const found = occurrences(routine, exerciseId);
  if (!found.length) return null;
  const working = found.flatMap((exercise) => exercise.sets.filter(isWorkingSet));
  const weights = numbers(working.map((set) => set.weight_kg));
  const starts = numbers(working.map((set) => set.rep_range?.start));
  const ends = numbers(working.map((set) => set.rep_range?.end));
  return {
    weightKg: weights.length ? Math.max(...weights) : null,
    repMin: starts.length ? Math.min(...starts) : null,
    repMax: ends.length ? Math.max(...ends) : null,
    restSeconds: found[0]!.rest_seconds ?? null,
  };
}

const omit = (item: Record<string, unknown>, level: RoutineLevel): Record<string, unknown> => Object.fromEntries(Object.entries(item).filter(([key]) => !ROUTINE_READ_ONLY[level].has(key)));
// en el orden de su index si todos lo traen; si no, el que vino
const byIndex = <T extends { index?: number | null }>(items: readonly T[]): T[] => (items.every((item) => typeof item.index === 'number') ? [...items].sort((a, b) => a.index! - b.index!) : [...items]);

// por qué un cambio no se puede escribir sin tocar más de lo que dice: el ejercicio no está, aparece más de una vez
// (una aparición de descarga recibiría el mismo peso), no tiene series efectivas, o estas no comparten el peso (series
// en rampa) o el rango (o alguna no lo tiene: repeticiones fijas) que el cambio fija; o el cambio se sale de sus límites
// (checkRoutineChange)
export const ROUTINE_CHANGE_ISSUES = ['missing', 'repeated', 'no_working_sets', 'mixed_weights', 'mixed_ranges', 'no_weight', 'weight_step', 'rep_bounds', 'rest_bounds'] as const;
export type RoutineChangeIssue = (typeof ROUTINE_CHANGE_ISSUES)[number];

const weightChange = (change: RoutineChange): boolean => change.weightKg !== null;
const rangeChange = (change: RoutineChange): boolean => change.repMin !== null || change.repMax !== null;
const distinct = (values: readonly unknown[]): number => new Set(values.map((value) => JSON.stringify(value ?? null))).size;

/** los límites de `change` frente al ejercicio como está (`state`): el paso de peso (y que haya peso que cambiar), el
 *  rango que queda tras aplicarlo y el descanso. lo comprueban la tool del agente y el cuerpo del PUT */
export function checkRoutineChange(state: RoutineChange, change: RoutineChange): RoutineChangeIssue[] {
  const { maxStepKg, maxStepRatio, minReps, maxReps, minRestSeconds, maxRestSeconds } = ROUTINE_CHANGE_LIMITS;
  const start = change.repMin ?? state.repMin;
  const end = change.repMax ?? state.repMax;
  const weightIssue: RoutineChangeIssue | null =
    change.weightKg === null ? null : state.weightKg === null ? 'no_weight' : Math.abs(change.weightKg - state.weightKg) > Math.max(maxStepKg, state.weightKg * maxStepRatio) + LOAD_EPSILON_KG ? 'weight_step' : null;
  const rangeIssue = rangeChange(change) && !(start !== null && end !== null && minReps <= start && start <= end && end <= maxReps);
  const restIssue = change.restSeconds !== null && !(minRestSeconds <= change.restSeconds && change.restSeconds <= maxRestSeconds);
  return [...(weightIssue ? [weightIssue] : []), ...(rangeIssue ? (['rep_bounds'] as const) : []), ...(restIssue ? (['rest_bounds'] as const) : [])];
}

/** lo que impide escribir `change` sobre el ejercicio tal cual; vacío si se puede */
export function routineChangeIssues(routine: WritableRoutine, exerciseId: string, change: RoutineChange): RoutineChangeIssue[] {
  const found = occurrences(routine, exerciseId);
  if (!found.length) return ['missing'];
  if (found.length > 1) return ['repeated'];
  const working = found[0]!.sets.filter(isWorkingSet);
  if ((weightChange(change) || rangeChange(change)) && !working.length) return ['no_working_sets'];
  return [
    ...(weightChange(change) && distinct(working.map((set) => set.weight_kg)) > 1 ? (['mixed_weights'] as const) : []),
    ...(rangeChange(change) && (working.some((set) => !set.rep_range) || distinct(working.map((set) => [set.rep_range?.start, set.rep_range?.end])) > 1) ? (['mixed_ranges'] as const) : []),
    ...checkRoutineChange(exerciseState(routine, exerciseId)!, change),
  ];
}

/** el cuerpo del PUT a partir del GET con `change` sobre el ejercicio, o por qué no: shape si el ejercicio no está,
 *  unsupported si escribirlo tocaría más de lo que dice */
export function routinePutBody(routine: WritableRoutine, exerciseId: string, change: RoutineChange): { body: HevyRoutinePut } | { failure: RoutineFailure } {
  const issues = routineChangeIssues(routine, exerciseId, change);
  if (issues.length) return { failure: issues.includes('missing') ? 'shape' : 'unsupported' };
  return {
    body: routinePutShape(routine, {
      exerciseId,
      exercise: change.restSeconds === null ? {} : { rest_seconds: change.restSeconds },
      set: (set) => ({
        ...(isWorkingSet(set) && weightChange(change) ? { weight_kg: change.weightKg } : {}),
        ...(isWorkingSet(set) && rangeChange(change) ? { rep_range: { ...set.rep_range, start: change.repMin ?? set.rep_range!.start, end: change.repMax ?? set.rep_range!.end } } : {}),
      }),
    }),
  };
}

// lo que cambia en un ejercicio (sus campos y los de cada serie) al llevarlo al PUT
interface ExerciseEdit {
  exerciseId: string;
  exercise: Record<string, unknown>;
  set: (set: RoutineSet) => Record<string, unknown>;
}

/** el GET llevado a la forma del PUT: sin los campos de solo lectura y en el orden de index, con `edit` aplicado a su
 *  ejercicio (sin él, la rutina tal cual: lo que restore-routine vuelve a escribir) */
export const routinePutShape = (routine: WritableRoutine, edit?: ExerciseEdit): HevyRoutinePut => {
  const exercises = byIndex(routine.exercises).map((exercise) => {
    const target = edit?.exerciseId === exercise.exercise_template_id ? edit : null;
    return { ...omit(exercise, 'exercise'), ...target?.exercise, sets: byIndex(exercise.sets).map((set) => ({ ...omit(set, 'set'), ...target?.set(set) })) };
  });
  return { routine: { ...omit(routine, 'routine'), exercises } } as HevyRoutinePut;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
// las rutas (solo claves e índices, nunca valores) donde difieren: números con tolerancia, ausente = null, listas de
// la misma longitud
const diffPaths = (a: unknown, b: unknown, path: string): string[] => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < WEIGHT_EPSILON_KG ? [] : [path];
  if (Array.isArray(a) || Array.isArray(b))
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length ? a.flatMap((item, i) => diffPaths(item, b[i], `${path}[${i}]`)) : [path];
  if (isRecord(a) && isRecord(b)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) => diffPaths(a[key], b[key], `${path}.${key}`));
  return (a ?? null) === (b ?? null) ? [] : [path];
};

/** lo que el re-GET (en la forma del PUT) no tiene como se envió: vacío si es exactamente el cuerpo, con las mismas
 *  apariciones y series. solo rutas, para el log */
export const routineDrift = (sent: HevyRoutinePut, after: WritableRoutine): string[] => diffPaths(sent.routine, routinePutShape(after).routine, 'routine');

/** las claves de cada nivel del GET y del PUT de una rutina en una spec publicada (siguiendo sus $ref); null si no se
 *  encuentran */
export function routineSpecKeysOf(spec: unknown): { get: Record<RoutineLevel, string[]>; put: Record<RoutineLevel, string[]> } | null {
  type Node = { $ref?: string; properties?: Record<string, Node>; items?: Node; content?: Record<string, { schema?: Node }>; [key: string]: unknown };
  const root = spec as { paths?: Record<string, Record<string, Node>>; components?: { schemas?: Record<string, Node> } } | null;
  const resolve = (node: Node | undefined): Node | undefined => (node?.$ref ? root?.components?.schemas?.[node.$ref.split('/').at(-1)!] : node);
  const json = (node: Node | undefined) => resolve(node?.content?.['application/json']?.schema);
  const levels = (routine: Node | undefined): Record<RoutineLevel, string[]> | null => {
    const exercise = resolve(resolve(routine?.properties?.exercises)?.items);
    const set = resolve(resolve(exercise?.properties?.sets)?.items);
    const keys = [routine, exercise, set].map((node) => Object.keys(node?.properties ?? {}).sort());
    return keys.every((list) => list.length) ? (Object.fromEntries(LEVELS.map((level, i) => [level, keys[i]!])) as Record<RoutineLevel, string[]>) : null;
  };
  const path = root?.paths?.['/v1/routines/{routineId}'];
  const get = levels(resolve(json((path?.get?.responses as Record<string, Node> | undefined)?.['200'])?.properties?.routine));
  const put = levels(resolve(json(path?.put?.requestBody as Node | undefined)?.properties?.routine));
  return get && put ? { get, put } : null;
}
