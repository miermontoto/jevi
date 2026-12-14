// métricas (/api/metrics): los bundles del motor sobre lo guardado del titular, calculados en cada petición (nada se
// guarda: los mismos datos dan el mismo bundle y el mismo hash), y el perfil corporal del prior del tdee. todo bajo el
// consentimiento de salud; fechas, ids y objetivo van en la query, que no llega a los spans
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  addDays,
  BMR_SEXES,
  BODY_PROFILE_LIMITS,
  DEFAULT_GOAL,
  DEFAULT_TIMEZONE,
  EMPTY_BODY_PROFILE,
  GOAL_KINDS,
  GOAL_RATES,
  localDate,
  weekStartOf,
  type BodyProfile,
  type DayBundle,
  type Goal,
  type WeekBundle,
  type WorkoutBundle,
} from '@jevi/contracts';
import { buildDayBundle, buildWeekBundle, buildWorkoutBundle } from '@jevi/metrics';
import { getBodyProfile, updateBodyProfile } from '../queries/users.js';
import { loadHistory, METRICS_HISTORY_DAYS } from '../services/metrics.js';
import { localDateSchema } from './nutrition-schemas.js';
import { API_ERRORS, HTTP_STATUS } from '../constants.js';
import { requireHealthConsent } from './guards.js';
import type { AppEnv } from '../app-env.js';

// un día de margen: la zona del navegador puede ir por delante de la guardada
const FUTURE_MARGIN_DAYS = 1;
const DAYS_PER_WEEK = 7;
const MAX_RATE = Math.max(...Object.values(GOAL_RATES).map((rate) => rate.max));
const MAX_ID_LENGTH = 64;
const YEAR_DIGITS = 4;

const goalQuery = {
  goal: z.enum(GOAL_KINDS).default(DEFAULT_GOAL.kind),
  rate: z.coerce.number().finite().min(0).max(MAX_RATE).optional(),
};
const goalOf = ({ goal, rate }: { goal: Goal['kind']; rate?: number }): Goal => ({ kind: goal, ratePctPerWeek: rate ?? GOAL_RATES[goal].default });
const weekQuery = z.object({ start: localDateSchema.optional(), ...goalQuery });
const dayQuery = z.object({ date: localDateSchema.optional(), ...goalQuery });
const workoutQuery = z.object({ id: z.string().min(1).max(MAX_ID_LENGTH), ...goalQuery });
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

const metrics = new Hono<AppEnv>();
metrics.use(requireHealthConsent);

metrics.get('/week', (c) => {
  const query = weekQuery.safeParse(c.req.query());
  const timezone = timezoneOf(c);
  const today = localDate(Date.now(), timezone);
  if (!query.success) return invalid(c);
  const weekStart = weekStartOf(query.data.start ?? today);
  if (weekStart > addDays(today, FUTURE_MARGIN_DAYS)) return invalid(c);
  const history = loadHistory(c.get('user').id, timezone, addDays(weekStart, -METRICS_HISTORY_DAYS), minOf(today, addDays(weekStart, DAYS_PER_WEEK - 1)));
  return c.json<WeekBundle>(buildWeekBundle(history, { asOf: today, goal: goalOf(query.data) }, weekStart));
});

metrics.get('/day', (c) => {
  const query = dayQuery.safeParse(c.req.query());
  const timezone = timezoneOf(c);
  const today = localDate(Date.now(), timezone);
  if (!query.success) return invalid(c);
  const date = query.data.date ?? today;
  if (date > addDays(today, FUTURE_MARGIN_DAYS)) return invalid(c);
  const history = loadHistory(c.get('user').id, timezone, addDays(date, -METRICS_HISTORY_DAYS), minOf(today, date));
  return c.json<DayBundle>(buildDayBundle(history, { asOf: today, goal: goalOf(query.data) }, date));
});

metrics.get('/workout', (c) => {
  const query = workoutQuery.safeParse(c.req.query());
  const timezone = timezoneOf(c);
  const today = localDate(Date.now(), timezone);
  if (!query.success) return invalid(c);
  const history = loadHistory(c.get('user').id, timezone, addDays(today, -METRICS_HISTORY_DAYS), today);
  const bundle = buildWorkoutBundle(history, { asOf: today, goal: goalOf(query.data) }, query.data.id);
  return bundle ? c.json<WorkoutBundle>(bundle) : c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
});

metrics.get('/profile', (c) => c.json<BodyProfile>(getBodyProfile(c.get('user').id) ?? EMPTY_BODY_PROFILE));

metrics.put('/profile', async (c) => {
  const body = profileSchema.safeParse(await c.req.json().catch(() => null));
  const maxBirthYear = Number(localDate(Date.now(), timezoneOf(c)).slice(0, YEAR_DIGITS)) - BODY_PROFILE_LIMITS.minAgeYears;
  if (!body.success || (body.data.birthYear ?? 0) > maxBirthYear) return invalid(c);
  updateBodyProfile(c.get('user').id, body.data);
  return c.body(null, HTTP_STATUS.noContent);
});

export default metrics;
