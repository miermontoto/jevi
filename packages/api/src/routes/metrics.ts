// métricas (/api/metrics): los bundles del motor sobre lo guardado del titular, calculados en cada petición (nada se
// guarda: los mismos datos dan el mismo bundle y el mismo hash), el perfil corporal del prior del tdee, el objetivo
// (guardado; goal y rate en la query lo sustituyen en esa petición) y los objetivos propios. todo bajo el
// consentimiento de salud, y los ejercicios con su historia (solo para la web); fechas, ids y objetivo van en la query o el cuerpo, que no llegan a los spans
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  addDays,
  BMR_SEXES,
  BODY_PROFILE_LIMITS,
  DEFAULT_TIMEZONE,
  EMPTY_BODY_PROFILE,
  GOAL_KINDS,
  GOAL_RATES,
  localDate,
  TARGETS_ERROR,
  TARGETS_LIMITS,
  weekStartOf,
  type BodyProfile,
  type DayBundle,
  type ExerciseHistory,
  type ExerciseListResponse,
  type Goal,
  type GoalResponse,
  type TargetsErrorResponse,
  type WeekBundle,
  type WorkoutBundle,
} from '@jevi/contracts';
import { buildDayBundle } from '@jevi/metrics';
import { getBodyProfile, updateBodyProfile } from '../queries/users.js';
import { getUserGoal, saveUserGoal, saveUserTargets } from '../queries/weekly.js';
import { exercise, exercises, goalOf, goalView, loadHistory, METRICS_HISTORY_DAYS, setUserTargets, weekBundle, workoutBundle } from '../services/metrics.js';
import { localDateSchema } from './nutrition-schemas.js';
import { API_ERRORS, HEVY_ID_MAX_CHARS, HTTP_STATUS } from '../constants.js';
import { requireHealthConsent } from './guards.js';
import type { AppEnv } from '../app-env.js';

// un día de margen: la zona del navegador puede ir por delante de la guardada
const FUTURE_MARGIN_DAYS = 1;
const MAX_RATE = Math.max(...Object.values(GOAL_RATES).map((rate) => rate.max));
const YEAR_DIGITS = 4;

const goalQuery = {
  goal: z.enum(GOAL_KINDS).optional(),
  rate: z.coerce.number().finite().min(0).max(MAX_RATE).optional(),
};
const goalSchema = z
  .object({ kind: z.enum(GOAL_KINDS), ratePctPerWeek: z.number().finite().min(0) })
  .strict()
  .refine((goal) => goal.ratePctPerWeek <= GOAL_RATES[goal.kind].max);
const targetsSchema = z
  .object({
    kcal: z.number().int().min(TARGETS_LIMITS.minKcal).max(TARGETS_LIMITS.maxKcal),
    proteinG: z.number().finite().min(0).max(TARGETS_LIMITS.maxGrams),
    fatG: z.number().finite().min(0).max(TARGETS_LIMITS.maxGrams),
  })
  .strict();
const weekQuery = z.object({ start: localDateSchema.optional(), ...goalQuery });
const dayQuery = z.object({ date: localDateSchema.optional(), ...goalQuery });
const exerciseQuery = z.object({ id: z.string().min(1).max(HEVY_ID_MAX_CHARS) });
const workoutQuery = exerciseQuery.extend(goalQuery);
const profileSchema = z
  .object({
    sex: z.enum(BMR_SEXES).nullable(),
    birthYear: z.number().int().min(BODY_PROFILE_LIMITS.minBirthYear).nullable(),
    heightCm: z.number().finite().min(BODY_PROFILE_LIMITS.minHeightCm).max(BODY_PROFILE_LIMITS.maxHeightCm).nullable(),
  })
  .strict();

const invalid = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
const timezoneOf = (c: Context<AppEnv>) => c.get('user').timezone ?? DEFAULT_TIMEZONE;
const minOf = (a: string, b: string) => (a < b ? a : b);
// el de la query si viene (su ritmo por defecto sin rate), si no el guardado
const goalFor = (c: Context<AppEnv>, { goal, rate }: { goal?: Goal['kind']; rate?: number }): Goal =>
  goal ? { kind: goal, ratePctPerWeek: rate ?? GOAL_RATES[goal].default } : goalOf(getUserGoal(c.get('user').id));

const metrics = new Hono<AppEnv>();
metrics.use(requireHealthConsent);

metrics.get('/week', (c) => {
  const query = weekQuery.safeParse(c.req.query());
  const timezone = timezoneOf(c);
  const today = localDate(Date.now(), timezone);
  if (!query.success) return invalid(c);
  const weekStart = weekStartOf(query.data.start ?? today);
  if (weekStart > addDays(today, FUTURE_MARGIN_DAYS)) return invalid(c);
  return c.json<WeekBundle>(weekBundle(c.get('user').id, timezone, weekStart, goalFor(c, query.data), today));
});

metrics.get('/day', (c) => {
  const query = dayQuery.safeParse(c.req.query());
  const timezone = timezoneOf(c);
  const today = localDate(Date.now(), timezone);
  if (!query.success) return invalid(c);
  const date = query.data.date ?? today;
  if (date > addDays(today, FUTURE_MARGIN_DAYS)) return invalid(c);
  const history = loadHistory(c.get('user').id, timezone, addDays(date, -METRICS_HISTORY_DAYS), minOf(today, date));
  return c.json<DayBundle>(buildDayBundle(history, { asOf: today, goal: goalFor(c, query.data) }, date));
});

metrics.get('/workout', (c) => {
  const query = workoutQuery.safeParse(c.req.query());
  const timezone = timezoneOf(c);
  const today = localDate(Date.now(), timezone);
  if (!query.success) return invalid(c);
  const bundle = workoutBundle(c.get('user').id, timezone, query.data.id, goalFor(c, query.data), today);
  return bundle ? c.json<WorkoutBundle>(bundle) : c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
});

metrics.get('/exercises', (c) => {
  const timezone = timezoneOf(c);
  return c.json<ExerciseListResponse>({ exercises: exercises(c.get('user').id, timezone, localDate(Date.now(), timezone)) });
});

metrics.get('/exercise', (c) => {
  const query = exerciseQuery.safeParse(c.req.query());
  if (!query.success) return invalid(c);
  const timezone = timezoneOf(c);
  const history = exercise(c.get('user').id, timezone, query.data.id, localDate(Date.now(), timezone));
  return history ? c.json<ExerciseHistory>(history) : c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
});

metrics.get('/profile', (c) => c.json<BodyProfile>(getBodyProfile(c.get('user').id) ?? EMPTY_BODY_PROFILE));

metrics.put('/profile', async (c) => {
  const body = profileSchema.safeParse(await c.req.json().catch(() => null));
  const maxBirthYear = Number(localDate(Date.now(), timezoneOf(c)).slice(0, YEAR_DIGITS)) - BODY_PROFILE_LIMITS.minAgeYears;
  if (!body.success || (body.data.birthYear ?? 0) > maxBirthYear) return invalid(c);
  updateBodyProfile(c.get('user').id, body.data);
  return c.body(null, HTTP_STATUS.noContent);
});

metrics.get('/goal', (c) => c.json<GoalResponse>(goalView(c.get('user').id)));

metrics.put('/goal', async (c) => {
  const body = goalSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  saveUserGoal(c.get('user').id, body.data);
  return c.body(null, HTTP_STATUS.noContent);
});

// a mano: las mismas reglas que una propuesta confirmada (setUserTargets), sin el tope de paso
metrics.put('/targets', async (c) => {
  const body = targetsSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  const userId = c.get('user').id;
  const result = setUserTargets(userId, timezoneOf(c), body.data, { source: 'manual', hevyDerived: false, proposal: null }, Date.now());
  if ('issues' in result) return c.json<TargetsErrorResponse>({ error: TARGETS_ERROR, issues: result.issues }, HTTP_STATUS.unprocessable);
  return c.json<GoalResponse>(goalView(userId));
});

// vuelve a los calculados
metrics.delete('/targets', (c) => {
  saveUserTargets(c.get('user').id, null, false);
  return c.body(null, HTTP_STATUS.noContent);
});

export default metrics;
