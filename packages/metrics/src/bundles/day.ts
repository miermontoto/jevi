// day_bundle/1: un día local con su ingesta y estado, el peso del día y la tendencia hasta él, los objetivos en vigor
// esa semana, lo que falta para ellos, sus entrenos y anclas de registro, energía y proteína
import { BUNDLE_SCHEMAS, weekStartOf, type DayBundle, type DayFields, type DayIntake, type DayStatus } from '@jevi/contracts';
import { targetsDuring } from '../body/targets.js';
import { trendAt } from '../body/weight.js';
import { METRICS_VERSION } from '../version.js';
import { round } from '../stats.js';
import type { BuildOptions, History } from '../types.js';
import { contextOf, dayIntakeOf, DIGITS, roundTargets } from './context.js';
import { anchor, field, scoreAtLeast, scoreAtMost, seal } from './fields.js';
import { WEEK_ANCHORS } from './week.js';
import { setsOf } from '../training/summary.js';

export const DAY_LOGGING_SCORE: Readonly<Record<DayStatus, number>> = { complete: 5, partial: 3, unlogged: 1 };

export function buildDayBundle(history: History, { asOf, goal }: BuildOptions, date: string): DayBundle {
  const cutoff = asOf < date ? asOf : date;
  const ctx = contextOf(history, cutoff, goal);
  const day = date <= asOf ? history.days.find((d) => d.date === date) : undefined;
  const intake = field<DayIntake>('intake', false, dayIntakeOf(date, day));
  const weighIn = ctx.weights.find((w) => w.date === date);
  const weight = weighIn ? field('weight', weighIn.hevy_derived, { date, kg: round(weighIn.kg, DIGITS.kg) }) : null;
  const point = trendAt(ctx.trend, cutoff);
  const trend = point && field('weight_trend', point.hevy_derived, { date: point.date, kg: round(point.kg, DIGITS.kg), trendKg: round(point.trendKg, DIGITS.kg) });
  const during = targetsDuring(ctx.chain, weekStartOf(date));
  const targets = during && field('targets', during.hevy_derived, roundTargets(during.targets));
  const remaining =
    targets &&
    field('remaining', targets.hevy_derived, {
      kcal: round(targets.value.kcal - (intake.value.kcal ?? 0), DIGITS.kcal),
      protein: round(targets.value.proteinG - (intake.value.protein ?? 0), DIGITS.grams),
      carbs: round(targets.value.carbsG - (intake.value.carbs ?? 0), DIGITS.grams),
      fat: round(targets.value.fatG - (intake.value.fat ?? 0), DIGITS.grams),
    });
  const workouts = history.workouts
    .filter((workout) => workout.date === date && date <= asOf)
    .sort((a, b) => a.startMs - b.startMs)
    .map((workout) => {
      const mine = ctx.exposures.filter((exposure) => exposure.workoutId === workout.id);
      return field(`workout.${workout.id}`, workout.hevy_derived || mine.some((e) => e.hevy_derived), {
        id: workout.id,
        title: workout.title,
        date: workout.date,
        durationMin: workout.durationMin,
        exercises: mine.length,
        workingSets: round(setsOf(mine), DIGITS.sets),
      });
    });

  const eaten = intake.value.status === 'complete' ? intake.value : null;
  const anchors = [
    anchor('logging', DAY_LOGGING_SCORE[intake.value.status], [intake]),
    targets && eaten?.kcal != null ? anchor('energy', scoreAtMost(Math.abs(eaten.kcal - targets.value.kcal) / targets.value.kcal, WEEK_ANCHORS.energy), [intake, targets]) : null,
    targets && eaten?.protein != null ? anchor('protein', scoreAtLeast(eaten.protein / targets.value.proteinG, WEEK_ANCHORS.protein), [intake, targets]) : null,
  ].filter((a) => a !== null);

  const fields: DayFields = { intake, weight, trend, targets, remaining, workouts, anchors };
  return seal<DayBundle>({ schema: BUNDLE_SCHEMAS.day, metricsVersion: METRICS_VERSION, asOf: cutoff, date, fields });
}
