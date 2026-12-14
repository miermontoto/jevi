// week_bundle/1: la semana iso de `weekStart` vista al acabar (o hoy, si está en curso): ingesta, peso y su pendiente,
// tdee, objetivos en vigor y los que fija, entreno (adherencia, volumen por músculo con sus zonas, ejercicios con
// tendencia de e1rm, récords y doble progresión), descarga, calidad de datos y anclas. ids estables: el evaluador
// los cita como evidencia
import {
  addDays,
  BUNDLE_SCHEMAS,
  daysBetween,
  MUSCLE_GROUPS,
  type DayIntake,
  type ExerciseSummary,
  type Field,
  type IntakeWeek,
  type MuscleVolume,
  type Tdee,
  type WeekBundle,
  type WeekFields,
} from '@jevi/contracts';
import { goalRate, targetsAfter, targetsDuring } from '../body/targets.js';
import { tdeeAt } from '../body/tdee.js';
import { pctOf, perWeek, trendAt, weightSlope } from '../body/weight.js';
import { METRICS_VERSION } from '../version.js';
import { mean, round, theilSen } from '../stats.js';
import { progressionFor } from '../training/progression.js';
import { dataQuality, deload, setsOf, trainingWeek, BASELINE_WEEKS } from '../training/summary.js';
import { RP_LANDMARKS, tallyMuscles, volumeZone } from '../training/volume.js';
import type { BuildOptions, History } from '../types.js';
import { contextOf, DIGITS, recordValue, roundOrNull, roundTargets, type Context } from './context.js';
import { anchor, field, scoreAtLeast, scoreAtMost, seal, type Thresholds } from './fields.js';

export const TREND_WEEKS = 8;
export const TREND_MIN_POINTS = 3;
export const TDEE_HISTORY_WEEKS = 8;
// banda del tdee: ±1,96 σ
export const TDEE_BAND_Z = 1.96;
export const WEEK_ANCHORS = {
  logging: [0.85, 0.7, 0.4, 0.01],
  energy: [0.05, 0.1, 0.15, 0.25],
  protein: [0.95, 0.85, 0.75, 0.6],
  weightRate: [0.15, 0.3, 0.5, 0.75],
  share: [0.8, 0.6, 0.4, 0.2],
} as const satisfies Record<string, Thresholds>;
const DAYS_PER_WEEK = 7;
const WEEK_LAST_DAY = DAYS_PER_WEEK - 1;
const GOAL_SIGN = { cut: -1, maintain: 0, bulk: 1 } as const;
const PRODUCTIVE: ReadonlySet<string> = new Set(['productive', 'high']);

const inRange = (date: string, from: string, to: string) => date >= from && date <= to;

function intakeOf(history: History, weekStart: string, cutoff: string): IntakeWeek {
  const byDay = new Map(history.days.map((day) => [day.date, day]));
  const elapsed = Math.max(0, Math.min(DAYS_PER_WEEK, daysBetween(weekStart, cutoff) + 1));
  const days: DayIntake[] = Array.from({ length: elapsed }, (_, i) => {
    const date = addDays(weekStart, i);
    const day = byDay.get(date);
    return day
      ? { date, status: day.status, kcal: round(day.kcal, DIGITS.kcal), protein: round(day.protein, DIGITS.grams), carbs: round(day.carbs, DIGITS.grams), fat: round(day.fat, DIGITS.grams) }
      : { date, status: 'unlogged', kcal: 0, protein: 0, carbs: 0, fat: 0 };
  });
  const complete = days.filter((day) => day.status === 'complete');
  return {
    days,
    completeDays: complete.length,
    partialDays: days.filter((day) => day.status === 'partial').length,
    unloggedDays: days.filter((day) => day.status === 'unlogged').length,
    meanKcal: roundOrNull(mean(complete.map((day) => day.kcal)), DIGITS.kcal),
    meanProtein: roundOrNull(mean(complete.map((day) => day.protein)), DIGITS.grams),
  };
}

function tdeeField(ctx: Context, weekStart: string): Field<Tdee> | null {
  const state = tdeeAt(ctx.tdee.weeks, weekStart);
  if (!state && ctx.tdee.prior === null) return null;
  const kcal = state ? state.kcal : ctx.tdee.prior;
  const sd = state?.variance ? Math.sqrt(state.variance) : null;
  const history = ctx.tdee.weeks.filter((week) => week.weekStart <= weekStart).slice(-TDEE_HISTORY_WEEKS);
  return field('tdee', state?.hevy_derived ?? ctx.tdee.priorHevy, {
    status: state?.status ?? 'warming',
    reason: state?.reason ?? null,
    kcal: roundOrNull(kcal, DIGITS.kcal),
    sd: roundOrNull(sd, DIGITS.kcal),
    low: kcal !== null && sd !== null ? round(kcal - TDEE_BAND_Z * sd, DIGITS.kcal) : null,
    high: kcal !== null && sd !== null ? round(kcal + TDEE_BAND_Z * sd, DIGITS.kcal) : null,
    prior: roundOrNull(ctx.tdee.prior, DIGITS.kcal),
    priorSource: state?.priorSource ?? (ctx.tdee.prior === null ? null : 'mifflin'),
    weeks: history.map((week) => ({
      weekStart: week.weekStart,
      status: week.status,
      reason: week.reason,
      kcal: roundOrNull(week.kcal, DIGITS.kcal),
      sd: roundOrNull(week.variance === null ? null : Math.sqrt(week.variance), DIGITS.kcal),
      observedKcal: roundOrNull(week.observedKcal, DIGITS.kcal),
      completeDays: week.completeDays,
      unloggedDays: week.unloggedDays,
    })),
  });
}

function volumeFields(ctx: Context, weekStart: string, cutoff: string): Field<MuscleVolume>[] {
  const thisWeek = tallyMuscles(ctx.exposures.filter((exposure) => inRange(exposure.date, weekStart, cutoff)));
  // los músculos de las semanas anteriores también salen (con 0 si esta semana no se entrenaron)
  const before = tallyMuscles(ctx.exposures.filter((exposure) => inRange(exposure.date, addDays(weekStart, -BASELINE_WEEKS * DAYS_PER_WEEK), addDays(weekStart, -1))));
  return MUSCLE_GROUPS.filter((muscle) => thisWeek.has(muscle) || before.has(muscle)).map((muscle) => {
    const sets = round(thisWeek.get(muscle)?.sets ?? 0, DIGITS.sets);
    const landmarks = RP_LANDMARKS[muscle];
    const hevy = (thisWeek.get(muscle)?.hevy_derived ?? false) || (before.get(muscle)?.hevy_derived ?? false);
    return field(`volume.${muscle}`, hevy, { muscle, sets, zone: volumeZone(sets, landmarks), landmarks });
  });
}

function exerciseFields(ctx: Context, weekStart: string, cutoff: string): Field<ExerciseSummary>[] {
  const windowStart = addDays(weekStart, -(TREND_WEEKS - 1) * DAYS_PER_WEEK);
  return [...ctx.groups.values()]
    .map((group) => group.filter((exposure) => inRange(exposure.date, windowStart, cutoff)))
    .filter((window) => window.length)
    .map((window) => {
      const latest = window.at(-1)!;
      const scored = window.filter((exposure) => exposure.best);
      const slope = scored.length >= TREND_MIN_POINTS ? theilSen(scored.map((exposure) => ({ x: daysBetween(windowStart, exposure.date), y: exposure.best!.kg }))) : null;
      const thisWeek = window.filter((exposure) => exposure.date >= weekStart);
      const best = thisWeek.reduce<(typeof thisWeek)[number]['best']>((top, exposure) => (exposure.best && (!top || exposure.best.kg > top.kg) ? exposure.best : top), null);
      return field(`exercise.${latest.templateId}`, window.some((exposure) => exposure.hevy_derived), {
        templateId: latest.templateId,
        title: latest.title,
        type: latest.type,
        sessions: thisWeek.length,
        bestE1rmKg: roundOrNull(best?.kg, DIGITS.e1rm),
        method: best?.method ?? null,
        trendKgPerWeek: roundOrNull(slope === null ? null : perWeek(slope), DIGITS.kg),
        points: scored.map((exposure) => ({ date: exposure.date, e1rmKg: round(exposure.best!.kg, DIGITS.e1rm) })),
      });
    })
    .sort((a, b) => (a.value.title < b.value.title ? -1 : a.value.title > b.value.title ? 1 : a.id < b.id ? -1 : 1));
}

export function buildWeekBundle(history: History, { asOf, goal }: BuildOptions, weekStart: string): WeekBundle {
  const weekEnd = addDays(weekStart, WEEK_LAST_DAY);
  const cutoff = asOf < weekEnd ? asOf : weekEnd;
  const ctx = contextOf(history, cutoff, goal);

  const intake = field('intake', false, intakeOf(history, weekStart, cutoff));
  const point = trendAt(ctx.trend, cutoff);
  const weight = point && field('weight', point.hevy_derived, { date: point.date, kg: round(point.kg, DIGITS.kg), trendKg: round(point.trendKg, DIGITS.kg) });
  const slope = weightSlope(ctx.weights, cutoff);
  const weightSlopeField =
    slope &&
    field('weight_slope', slope.hevy_derived, {
      kgPerWeek: round(perWeek(slope.kgPerDay), DIGITS.kg),
      pctPerWeek: round(pctOf(perWeek(slope.kgPerDay), slope.medianKg), DIGITS.pct),
      points: slope.points,
    });
  const tdee = tdeeField(ctx, weekStart);
  const during = targetsDuring(ctx.chain, weekStart);
  const after = targetsAfter(ctx.chain, weekStart);
  const targets = during && field('targets', during.hevy_derived, roundTargets(during.targets));
  const nextTargets = after && field('targets_next', after.hevy_derived, roundTargets(after.targets));

  // entreno
  const workouts = history.workouts.filter((workout) => inRange(workout.date, weekStart, cutoff));
  const weekExposures = ctx.exposures.filter((exposure) => inRange(exposure.date, weekStart, cutoff));
  const previousWeeks = Array.from({ length: BASELINE_WEEKS }, (_, i) => {
    const from = addDays(weekStart, -(i + 1) * DAYS_PER_WEEK);
    const to = addDays(from, WEEK_LAST_DAY);
    return { workouts: history.workouts.filter((workout) => inRange(workout.date, from, to)), exposures: ctx.exposures.filter((exposure) => inRange(exposure.date, from, to)) };
  });
  const trainingHevy = [...workouts, ...previousWeeks.flatMap((week) => week.workouts)].some((workout) => workout.hevy_derived) || weekExposures.some((e) => e.hevy_derived);
  const anyTraining = workouts.length > 0 || previousWeeks.some((week) => week.workouts.length > 0);
  const week = trainingWeek(workouts, weekExposures, previousWeeks.map((w) => w.workouts.length));
  const training = anyTraining
    ? field('training', trainingHevy, { ...week, workingSets: round(week.workingSets, DIGITS.sets), baselineWorkouts: roundOrNull(week.baselineWorkouts, DIGITS.sets) })
    : null;
  const volume = volumeFields(ctx, weekStart, cutoff);
  const exercises = exerciseFields(ctx, weekStart, cutoff);
  const prs = [...ctx.records.values()]
    .flat()
    .filter((pr) => inRange(pr.date, weekStart, cutoff) || (pr.resolvedOn !== null && inRange(pr.resolvedOn, weekStart, cutoff)) || pr.status === 'held')
    .map((pr) => field(`pr.${pr.templateId}.${pr.date}`, pr.hevy_derived, recordValue(pr)));
  const trendWindowStart = addDays(weekStart, -(TREND_WEEKS - 1) * DAYS_PER_WEEK);
  const progression = [...ctx.groups]
    .flatMap(([id, group]) => {
      const range = ctx.ranges.get(id);
      const recent = group.at(-1);
      const event = range && recent && recent.date >= trendWindowStart ? progressionFor(group, range) : null;
      return event ? [event] : [];
    })
    .map(({ hevy_derived, ...value }) => field(`progression.${value.templateId}`, hevy_derived, value))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const load = deload(setsOf(weekExposures), previousWeeks.map((w) => setsOf(w.exposures)));
  const deloadField = anyTraining
    ? field('deload', trainingHevy, { ...load, sets: round(load.sets, DIGITS.sets), baselineSets: roundOrNull(load.baselineSets, DIGITS.sets), ratio: roundOrNull(load.ratio, DIGITS.ratio) })
    : null;
  const weekRecords = [...ctx.records.values()].flat().filter((pr) => (pr.resolvedOn !== null && inRange(pr.resolvedOn, weekStart, cutoff)) || pr.status === 'held');
  const quality = weekExposures.length ? field('quality', weekExposures.some((e) => e.hevy_derived) || weekRecords.some((pr) => pr.hevy_derived), dataQuality(weekExposures, weekRecords)) : null;

  // anclas
  const anchors = [
    intake.value.days.length ? anchor('logging', scoreAtLeast(intake.value.completeDays / intake.value.days.length, WEEK_ANCHORS.logging), [intake]) : null,
    targets && intake.value.meanKcal !== null
      ? anchor('energy', scoreAtMost(Math.abs(intake.value.meanKcal - targets.value.kcal) / targets.value.kcal, WEEK_ANCHORS.energy), [intake, targets])
      : null,
    targets && intake.value.meanProtein !== null ? anchor('protein', scoreAtLeast(intake.value.meanProtein / targets.value.proteinG, WEEK_ANCHORS.protein), [intake, targets]) : null,
    weightSlopeField ? anchor('weight_rate', scoreAtMost(Math.abs(weightSlopeField.value.pctPerWeek - GOAL_SIGN[goal.kind] * goalRate(goal)), WEEK_ANCHORS.weightRate), [weightSlopeField]) : null,
    volume.length ? anchor('training_volume', scoreAtLeast(volume.filter((v) => PRODUCTIVE.has(v.value.zone)).length / volume.length, WEEK_ANCHORS.share), volume) : null,
    exercises.some((e) => e.value.trendKgPerWeek !== null)
      ? anchor(
          'progression',
          scoreAtLeast(exercises.filter((e) => (e.value.trendKgPerWeek ?? -1) >= 0).length / exercises.filter((e) => e.value.trendKgPerWeek !== null).length, WEEK_ANCHORS.share),
          exercises.filter((e) => e.value.trendKgPerWeek !== null),
        )
      : null,
  ].filter((a) => a !== null);

  const fields: WeekFields = { intake, weight, weightSlope: weightSlopeField, tdee, targets, nextTargets, training, volume, exercises, prs, progression, deload: deloadField, quality, anchors };
  return seal<WeekBundle>({ schema: BUNDLE_SCHEMAS.week, metricsVersion: METRICS_VERSION, asOf: cutoff, weekStart, weekEnd, fields });
}
