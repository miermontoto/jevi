// workout_bundle/1: un entreno con sus ejercicios (series clasificadas, mejor e1rm frente a la exposición anterior),
// series por músculo, los récords que hizo, la doble progresión tras él y anclas de rendimiento y esfuerzo. todo
// sale de entrenos, así que uno de hevy queda vacío en nutritionOnly; null si no existe hasta `asOf`
import { BUNDLE_SCHEMAS, MUSCLE_GROUPS, type WorkoutBundle, type WorkoutFields } from '@jevi/contracts';
import { METRICS_VERSION } from '../version.js';
import { round } from '../stats.js';
import { progressionFor } from '../training/progression.js';
import { isWorking } from '../training/sets.js';
import { setsOf } from '../training/summary.js';
import { tallyMuscles } from '../training/volume.js';
import type { BuildOptions, History } from '../types.js';
import { contextOf, DIGITS, recordValue, roundOrNull } from './context.js';
import { anchor, field, scoreAtLeast, seal } from './fields.js';
import { WEEK_ANCHORS } from './week.js';

const PCT = 100;
// esfuerzo útil: series efectivas con rpe entre 7 y 9
export const EFFORT_RPE = { min: 7, max: 9 } as const;

export function buildWorkoutBundle(history: History, { asOf, goal }: BuildOptions, workoutId: string): WorkoutBundle | null {
  const workout = history.workouts.find((w) => w.id === workoutId && w.date <= asOf);
  if (!workout) return null;
  const ctx = contextOf(history, asOf, goal);
  const mine = ctx.exposures.filter((exposure) => exposure.workoutId === workout.id);

  const exercises = mine.map((exposure) => {
    const group = ctx.groups.get(exposure.templateId) ?? [];
    const previous = group.slice(0, group.indexOf(exposure)).filter((e) => e.best).at(-1) ?? null;
    const best = exposure.best?.kg ?? null;
    const before = previous?.best?.kg ?? null;
    return field(`exercise.${exposure.templateId}`, exposure.hevy_derived || (previous?.hevy_derived ?? false), {
      templateId: exposure.templateId,
      title: exposure.title,
      type: exposure.type,
      sets: exposure.sets.map((set) => ({ ...set, loadKg: roundOrNull(set.loadKg, DIGITS.kg), e1rmKg: roundOrNull(set.e1rmKg, DIGITS.e1rm) })),
      bestE1rmKg: roundOrNull(best, DIGITS.e1rm),
      previousE1rmKg: roundOrNull(before, DIGITS.e1rm),
      deltaPct: best !== null && before ? round(((best - before) / before) * PCT, DIGITS.pct) : null,
    });
  });
  const tally = tallyMuscles(mine);
  const volume = MUSCLE_GROUPS.filter((muscle) => tally.has(muscle)).map((muscle) =>
    field(`volume.${muscle}`, tally.get(muscle)!.hevy_derived, { muscle, sets: round(tally.get(muscle)!.sets, DIGITS.sets) }),
  );
  const prs = [...ctx.records.values()]
    .flat()
    .filter((pr) => pr.workoutId === workout.id)
    .map((pr) => field(`pr.${pr.templateId}.${pr.date}`, pr.hevy_derived, recordValue(pr)));
  const progression = mine.flatMap((exposure) => {
    const range = ctx.ranges.get(exposure.templateId);
    const group = ctx.groups.get(exposure.templateId) ?? [];
    const event = range ? progressionFor(group.slice(0, group.indexOf(exposure) + 1), range) : null;
    return event ? [(({ hevy_derived, ...value }) => field(`progression.${value.templateId}`, hevy_derived, value))(event)] : [];
  });

  const info = field('workout', workout.hevy_derived, {
    id: workout.id,
    title: workout.title,
    date: workout.date,
    durationMin: workout.durationMin,
    exercises: mine.length,
    workingSets: round(setsOf(mine), DIGITS.sets),
  });
  const compared = exercises.filter((e) => e.value.deltaPct !== null);
  const rated = mine.flatMap((exposure) => exposure.sets.filter((set) => isWorking(set) && set.rpe !== null));
  const anchors = [
    compared.length ? anchor('performance', scoreAtLeast(compared.filter((e) => e.value.deltaPct! >= 0).length / compared.length, WEEK_ANCHORS.share), compared) : null,
    rated.length ? anchor('effort', scoreAtLeast(rated.filter((set) => set.rpe! >= EFFORT_RPE.min && set.rpe! <= EFFORT_RPE.max).length / rated.length, WEEK_ANCHORS.share), [info, ...exercises]) : null,
  ].filter((a) => a !== null);

  const fields: WorkoutFields = { workout: info, exercises, volume, prs, progression, anchors };
  return seal<WorkoutBundle>({ schema: BUNDLE_SCHEMAS.workout, metricsVersion: METRICS_VERSION, asOf, fields });
}
