// gasto adaptativo (tdee) con un kalman semanal. observación de cada semana iso cerrada = media de los días completos
// − ρ·pendiente (ρ = 7.700 kcal/kg, pendiente de 14 días en kg/día); q = 60² por semana; r crece con los días sin
// completar y los pesos que faltan. prior: mifflin–st jeor × actividad (sin perfil, la primera observación), con el
// estado acotado a 1.200–5.000. warming hasta 14 días de historial; paused con más de 3 de 7 días sin registrar, sin
// días completos o sin pendiente. un día sin registrar nunca cuenta como cero: solo entran los completos
import { addDays, daysBetween, weekStartOf, type BmrSex, type BodyProfile, type TdeePauseReason, type TdeePriorSource, type TdeeStatus } from '@jevi/contracts';
import { clamp, mean } from '../stats.js';
import type { DayInput, WeightInput } from '../types.js';
import { byDate, SLOPE_WINDOW_DAYS, weightSlope } from './weight.js';

export const KCAL_PER_KG = 7_700;
export const TDEE_Q = 60 ** 2;
export const TDEE_R_BASE = 300 ** 2;
export const TDEE_PRIOR_SD = 400;
export const TDEE_LIMITS = { min: 1_200, max: 5_000 } as const;
export const WARMING_DAYS = 14;
export const MAX_UNLOGGED_DAYS = 3;
// actividad del prior (moderada) mientras el perfil no la recoja
export const PRIOR_ACTIVITY = 1.55;
export const MIFFLIN = { kg: 10, cm: 6.25, age: 5, sex: { male: 5, female: -161 } satisfies Record<BmrSex, number> } as const;
const DAYS_PER_WEEK = 7;
const WEEK_LAST_DAY = DAYS_PER_WEEK - 1;

export const bmr = (profile: BodyProfile, kg: number, year: number): number | null =>
  profile.sex && profile.heightCm && profile.birthYear
    ? MIFFLIN.kg * kg + MIFFLIN.cm * profile.heightCm - MIFFLIN.age * (year - profile.birthYear) + MIFFLIN.sex[profile.sex]
    : null;

export interface TdeeState {
  weekStart: string;
  status: TdeeStatus;
  reason: TdeePauseReason | null;
  kcal: number | null;
  variance: number | null;
  observedKcal: number | null;
  completeDays: number;
  unloggedDays: number;
  prior: number | null;
  priorSource: TdeePriorSource | null;
  // algún peso de hevy entró en el estado (prior o pendientes)
  hevy_derived: boolean;
}

const yearOf = (date: string): number => Number(date.slice(0, 4));

export interface TdeeRun {
  prior: number | null;
  priorHevy: boolean;
  weeks: TdeeState[];
}

// estado tras cada semana iso cerrada hasta `asOf` (la de `asOf` solo si acaba ese día)
export function tdeeWeeks(days: readonly DayInput[], weights: readonly WeightInput[], profile: BodyProfile, asOf: string): TdeeRun {
  const sortedWeights = byDate(weights.filter((weight) => weight.date <= asOf));
  const logged = days.filter((day) => day.date <= asOf);
  const firstDay = [logged.map((day) => day.date), sortedWeights.map((weight) => weight.date)].flat().sort()[0];
  if (!firstDay) return { prior: null, priorHevy: false, weeks: [] };

  const firstWeight = sortedWeights[0];
  const mifflin = firstWeight ? bmr(profile, firstWeight.kg, yearOf(firstDay)) : null;
  const prior = mifflin === null ? null : clamp(mifflin * PRIOR_ACTIVITY, TDEE_LIMITS.min, TDEE_LIMITS.max);
  const byDay = new Map(logged.map((day) => [day.date, day]));

  const states: TdeeState[] = [];
  let x = prior;
  let variance = prior === null ? null : TDEE_PRIOR_SD ** 2;
  let priorSource: TdeePriorSource | null = prior === null ? null : 'mifflin';
  const priorHevy = prior !== null && firstWeight!.hevy_derived;
  let hevy = priorHevy;

  for (let weekStart = weekStartOf(firstDay); addDays(weekStart, WEEK_LAST_DAY) <= asOf; weekStart = addDays(weekStart, DAYS_PER_WEEK)) {
    const weekEnd = addDays(weekStart, WEEK_LAST_DAY);
    const week = Array.from({ length: DAYS_PER_WEEK }, (_, i) => byDay.get(addDays(weekStart, i)));
    const complete = week.filter((day): day is DayInput => day?.status === 'complete');
    const unloggedDays = week.filter((day) => !day).length;
    if (variance !== null) variance += TDEE_Q;

    const slope = weightSlope(sortedWeights, weekEnd);
    const warming = daysBetween(firstDay, weekEnd) + 1 < WARMING_DAYS;
    const reason: TdeePauseReason | null = warming
      ? null
      : unloggedDays > MAX_UNLOGGED_DAYS
        ? 'unlogged'
        : !complete.length
          ? 'no_complete_days'
          : !slope
            ? 'weights'
            : null;
    const observe = !warming && !reason && slope;
    const observedKcal = observe ? mean(complete.map((day) => day.kcal))! - KCAL_PER_KG * slope.kgPerDay : null;

    if (observe && observedKcal !== null) {
      const r = TDEE_R_BASE * (DAYS_PER_WEEK / complete.length) * (SLOPE_WINDOW_DAYS / slope.points);
      if (x === null || variance === null) {
        x = observedKcal;
        variance = r;
        priorSource = 'observation';
      } else {
        const gain = variance / (variance + r);
        x += gain * (observedKcal - x);
        variance *= 1 - gain;
      }
      x = clamp(x, TDEE_LIMITS.min, TDEE_LIMITS.max);
      hevy ||= slope.hevy_derived;
    }

    states.push({
      weekStart,
      status: warming ? 'warming' : reason ? 'paused' : 'ok',
      reason,
      kcal: x,
      variance,
      observedKcal,
      completeDays: complete.length,
      unloggedDays,
      prior,
      priorSource,
      hevy_derived: hevy,
    });
  }
  return { prior, priorHevy, weeks: states };
}

// el estado en vigor al acabar la semana de `weekStart`: el de la última semana cerrada hasta ella
export const tdeeAt = (states: readonly TdeeState[], weekStart: string): TdeeState | null => states.filter((state) => state.weekStart <= weekStart).at(-1) ?? null;
