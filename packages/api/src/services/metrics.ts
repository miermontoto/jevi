// el historial del titular para el motor (@jevi/metrics), leído de lo guardado: entrenos de hevy (su payload con zod
// tolerante: un ejercicio o una serie que no se entiende se salta, nunca tumba la petición; sus títulos, en una línea
// sin caracteres de control: el bundle llega a un agente), plantillas, rangos de las rutinas, el peso que cuenta cada
// día y la ingesta con su completitud. con `hevy: false` no entra nada de hevy
// (para la puerta de ia de hevy). y el objetivo del titular con sus objetivos propios, que se fijan a mano o al
// confirmar una propuesta de la revisión semanal por el mismo camino. ningún valor de salud va a logs ni spans
import { z } from 'zod';
import {
  addDays,
  DEFAULT_GOAL,
  EMPTY_BODY_PROFILE,
  EXERCISE_TYPES,
  localDate,
  SET_TYPES,
  weekStartOf,
  type ExerciseHistory,
  type ExerciseListItem,
  type ExerciseType,
  type Goal,
  type GoalKind,
  type GoalResponse,
  type SetType,
  type TargetIssue,
  type TargetsDraft,
  type TargetsSource,
  type UserTargets,
  type WeekBundle,
  type WeightSource,
  type WorkoutBundle,
} from '@jevi/contracts';
import {
  buildWeekBundle,
  buildWorkoutBundle,
  checkTargets,
  exerciseHistory,
  exerciseList,
  type DayInput,
  type ExerciseInput,
  type History,
  type RepRangeInput,
  type SetInput,
  type TargetsReference,
  type TemplateInput,
  type WeightInput,
  type WorkoutInput,
} from '@jevi/metrics';
import { listDayIntakes, listDayLogs, listMetricsRoutines, listMetricsTemplates, listMetricsWorkouts } from '../queries/metrics.js';
import { getBodyProfile } from '../queries/users.js';
import { listEffectiveWeights } from '../queries/weights.js';
import { getUserGoal, saveUserTargets, type SeenProposal } from '../queries/weekly.js';
import type { UserGoalRow } from '../db/schema.js';
import { oneLine } from './agent/untrusted.js';
import { AGENT_TEXT_MAX } from '../constants.js';

// dos años de peso e ingesta: de sobra para el kalman, y acota cada petición
export const METRICS_HISTORY_DAYS = 728;
// los entrenos, todos: un récord lo es de siempre, y es el mismo en la semana, el entreno y el ejercicio
const HISTORY_START = '1970-01-01';
const HEVY_WEIGHT: WeightSource = 'hevy';
const DEFAULT_EXERCISE: ExerciseType = 'weight_reps';
const DEFAULT_SET: SetType = 'normal';
const MS_PER_MINUTE = 60_000;
// la zona del titular puede ir hasta un día por detrás del utc del inicio
const TZ_MARGIN_MS = 86_400_000;
const WEEK_LAST_DAY = 6;
const DECIMALS = 10;
const tenth = (n: number): number => Math.round(n * DECIMALS) / DECIMALS;

// sin transform: triplica el coste de leer un historial entero (miles de series)
const num = z.number().finite().nullish();
const setSchema = z.object({ type: z.string().nullish(), weight_kg: num, reps: num, rpe: num, distance_meters: num, duration_seconds: num, rep_range: z.object({ start: num, end: num }).nullish() });
const exerciseSchema = z.object({ exercise_template_id: z.string().min(1), title: z.string().nullish(), sets: z.array(z.unknown()).nullish() });
const payloadSchema = z.object({ exercises: z.array(z.unknown()).nullish() });

type ParsedSet = z.infer<typeof setSchema>;

const titleOf = (title: string | null | undefined): string => oneLine(title, AGENT_TEXT_MAX.name) ?? '';
const oneOf = <T extends string>(values: readonly T[], value: string | null | undefined, fallback: T): T => values.find((v) => v === value) ?? fallback;

// los ejercicios que se entienden de un payload guardado, con sus series
function exercisesOf(payloadJson: string | null): { templateId: string; title: string; sets: ParsedSet[] }[] {
  let raw: unknown = null;
  try {
    raw = JSON.parse(payloadJson ?? 'null');
  } catch {
    // corrupto: se salta sin más (el mensaje de JSON.parse cita el texto, que no va al log)
  }
  const payload = payloadSchema.safeParse(raw);
  return (payload.success ? (payload.data.exercises ?? []) : []).flatMap((item) => {
    const exercise = exerciseSchema.safeParse(item);
    if (!exercise.success) return [];
    const sets = (exercise.data.sets ?? []).flatMap((value) => {
      const set = setSchema.safeParse(value);
      return set.success ? [set.data] : [];
    });
    return [{ templateId: exercise.data.exercise_template_id, title: titleOf(exercise.data.title), sets }];
  });
}

const setInput = (set: ParsedSet): SetInput => ({
  type: oneOf(SET_TYPES, set.type, DEFAULT_SET),
  weightKg: set.weight_kg ?? null,
  reps: set.reps ?? null,
  rpe: set.rpe ?? null,
  durationS: set.duration_seconds ?? null,
  distanceM: set.distance_meters ?? null,
});

// el rango de la rutina más reciente que tenga el ejercicio: del menor inicio al mayor final de sus series
function repRangesOf(routines: ReturnType<typeof listMetricsRoutines>): RepRangeInput[] {
  const ranges = new Map<string, RepRangeInput>();
  routines.forEach((routine) =>
    exercisesOf(routine.payloadJson).forEach(({ templateId, sets }) => {
      const bounds = sets.flatMap(({ rep_range: range }) => (range?.start && range.end && range.start <= range.end ? [range] : []));
      if (ranges.has(templateId) || !bounds.length) return;
      ranges.set(templateId, { templateId, min: Math.min(...bounds.map((b) => b.start!)), max: Math.max(...bounds.map((b) => b.end!)), hevy_derived: routine.hevyDerived });
    }),
  );
  return [...ranges.values()];
}

// sin fila de completitud, un día con algo registrado es parcial y uno sin nada no entra (nunca cuenta como cero)
function daysOf(userId: number, from: string, to: string): DayInput[] {
  const declared = new Map(listDayLogs(userId, from, to).map((row) => [row.date, row.completeness]));
  const intakes = new Map(listDayIntakes(userId, from, to).map((row) => [row.date, row]));
  return [...new Set([...declared.keys(), ...intakes.keys()])].sort().map((date) => {
    const intake = intakes.get(date);
    return { date, status: declared.get(date) ?? 'partial', kcal: intake?.kcal ?? 0, protein: intake?.protein ?? 0, carbs: intake?.carbs ?? 0, fat: intake?.fat ?? 0 };
  });
}

export function loadHistory(userId: number, timezone: string, from: string, to: string, { hevy = true, workoutsFrom = from } = {}): History {
  const keep = <T extends { hevyDerived: boolean }>(rows: T[]) => rows.filter((row) => hevy || !row.hevyDerived);
  const workouts = keep(listMetricsWorkouts(userId, new Date(Date.parse(workoutsFrom) - TZ_MARGIN_MS))).flatMap((row): WorkoutInput[] => {
    const startMs = row.startTime!.getTime();
    const date = localDate(startMs, timezone);
    if (date < workoutsFrom || date > to) return [];
    const exercises = exercisesOf(row.payloadJson).map(({ sets, ...exercise }): ExerciseInput => ({ ...exercise, sets: sets.map(setInput) }));
    const durationMin = row.endTime ? Math.max(0, Math.round((row.endTime.getTime() - startMs) / MS_PER_MINUTE)) : 0;
    return [{ id: row.id, title: titleOf(row.title), date, startMs, durationMin, exercises, hevy_derived: row.hevyDerived }];
  });
  const templates = keep(listMetricsTemplates(userId)).map(
    (row): TemplateInput => ({
      id: row.id,
      title: titleOf(row.title),
      type: oneOf(EXERCISE_TYPES, row.type, DEFAULT_EXERCISE),
      primary: row.primary ?? '',
      secondary: row.secondary ?? [],
      hevy_derived: row.hevyDerived,
    }),
  );
  const weights = listEffectiveWeights(userId, from, to)
    .filter((weight) => hevy || weight.source !== HEVY_WEIGHT)
    .map((weight): WeightInput => ({ date: weight.date, kg: weight.kg, hevy_derived: weight.source === HEVY_WEIGHT }));
  return {
    profile: getBodyProfile(userId) ?? EMPTY_BODY_PROFILE,
    templates,
    repRanges: repRangesOf(keep(listMetricsRoutines(userId))),
    workouts,
    weights,
    days: daysOf(userId, from, to),
  };
}

/** la semana iso de `weekStart` vista hoy (o al acabar, si ya acabó), con el historial que pide el motor */
export function weekBundle(userId: number, timezone: string, weekStart: string, goal: Goal, today: string, { hevy = true } = {}): WeekBundle {
  const weekEnd = addDays(weekStart, WEEK_LAST_DAY);
  const history = loadHistory(userId, timezone, addDays(weekStart, -METRICS_HISTORY_DAYS), today < weekEnd ? today : weekEnd, { hevy, workoutsFrom: HISTORY_START });
  return buildWeekBundle(history, { asOf: today, goal }, weekStart);
}

/** el entreno `workoutId` visto hoy, con el historial que pide el motor; null si no existe */
export function workoutBundle(userId: number, timezone: string, workoutId: string, goal: Goal, today: string): WorkoutBundle | null {
  const history = loadHistory(userId, timezone, addDays(today, -METRICS_HISTORY_DAYS), today, { workoutsFrom: HISTORY_START });
  return buildWorkoutBundle(history, { asOf: today, goal }, workoutId);
}

/** los ejercicios del titular, del último entrenado al más antiguo */
export const exercises = (userId: number, timezone: string, today: string): ExerciseListItem[] =>
  exerciseList(loadHistory(userId, timezone, addDays(today, -METRICS_HISTORY_DAYS), today, { workoutsFrom: HISTORY_START }), today);

/** la historia entera de un ejercicio; null si nunca lo hizo */
export const exercise = (userId: number, timezone: string, templateId: string, today: string): ExerciseHistory | null =>
  exerciseHistory(loadHistory(userId, timezone, addDays(today, -METRICS_HISTORY_DAYS), today, { workoutsFrom: HISTORY_START }), today, templateId);

/** el objetivo guardado; mantener si nunca eligió */
export const goalOf = (row: UserGoalRow | null): Goal => (row ? { kind: row.kind, ratePctPerWeek: row.ratePct } : DEFAULT_GOAL);

export const goalView = (userId: number): GoalResponse => {
  const row = getUserGoal(userId);
  return { goal: row && goalOf(row), targets: row?.targets ?? null };
};

/** las kcal vigentes: las propias del titular o, sin ellas, las calculadas más recientes del bundle */
export const currentKcal = (bundle: WeekBundle, userTargets: UserTargets | null): number | null =>
  userTargets?.kcal ?? (bundle.fields.nextTargets ?? bundle.fields.targets)?.value.kcal ?? null;

/** lo que acota unos objetivos en una semana: el peso y el suelo de sus objetivos más recientes, su tdee y el objetivo
 *  (el ritmo solo hacia su lado); null sin objetivos */
export function targetsReference(bundle: WeekBundle, goal: GoalKind, previousKcal: number | null): TargetsReference | null {
  const base = bundle.fields.nextTargets ?? bundle.fields.targets;
  return base && { weightKg: base.value.weightKg, floorKcal: base.value.floorKcal, tdeeKcal: bundle.fields.tdee?.value.kcal ?? null, previousKcal, goal };
}

export interface TargetsOrigin {
  source: TargetsSource;
  // de una propuesta sobre un bundle con datos de hevy: la desconexión los vacía
  hevyDerived: boolean;
  // la propuesta que se confirma con ellos, en la versión que vio el titular
  proposal: SeenProposal | null;
}

export type SetTargetsResult = { targets: UserTargets } | { issues: TargetIssue[] } | { closed: true };

/** los objetivos propios, a mano o al confirmar una propuesta: el mismo camino y las mismas reglas (suelo, ritmo del
 *  objetivo guardado, proteína, grasa e hidratos) frente a la semana en curso; los de una propuesta, además con el tope
 *  de paso frente a los vigentes de hoy. closed: la propuesta ya estaba decidida o cambió desde que se vio */
export function setUserTargets(userId: number, timezone: string, draft: TargetsDraft, origin: TargetsOrigin, now: number): SetTargetsResult {
  const today = localDate(now, timezone);
  const stored = getUserGoal(userId);
  const goal = goalOf(stored);
  const bundle = weekBundle(userId, timezone, weekStartOf(today), goal, today);
  const reference = targetsReference(bundle, goal.kind, origin.source === 'ai' ? currentKcal(bundle, stored?.targets ?? null) : null);
  if (!reference) return { issues: ['no_reference'] };
  const { issues, carbsG } = checkTargets(draft, reference);
  if (issues.length) return { issues };
  const targets: UserTargets = { kcal: Math.round(draft.kcal), proteinG: tenth(draft.proteinG), fatG: tenth(draft.fatG), carbsG, source: origin.source, setAt: now };
  return saveUserTargets(userId, targets, origin.hevyDerived, origin.proposal) ? { targets } : { closed: true };
}
