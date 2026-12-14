// bloques should de la semana, cada uno aparte: adherencia (entrenos frente a la media de las 4 semanas anteriores),
// descarga (series efectivas por debajo del 60 % de esa media) y calidad de datos (calentamientos probables, series
// sin rpe o sin carga, récords retenidos y rechazados)
import type { DataQuality, Deload, TrainingWeek } from '@jevi/contracts';
import { mean, sum } from '../stats.js';
import type { WorkoutInput } from '../types.js';
import type { Exposure } from './exposures.js';
import type { PrEvent } from './prs.js';
import { isWorking } from './sets.js';

export const BASELINE_WEEKS = 4;
export const DELOAD_RATIO = 0.6;
// con menos series de referencia no se habla de descarga
export const DELOAD_MIN_BASELINE_SETS = 10;

export const setsOf = (exposures: readonly Exposure[]): number => sum(exposures.flatMap((exposure) => exposure.sets.map((set) => set.factor)));

// semanas anteriores con algún entreno: sin historial, sin referencia
const baseline = (weeks: readonly number[]): number | null => (weeks.some((value) => value > 0) ? mean(weeks) : null);

export function trainingWeek(workouts: readonly WorkoutInput[], exposures: readonly Exposure[], previousWorkouts: readonly number[]): TrainingWeek {
  return {
    workouts: workouts.length,
    workingSets: setsOf(exposures),
    minutes: sum(workouts.map((workout) => workout.durationMin)),
    baselineWorkouts: baseline(previousWorkouts),
  };
}

export function deload(sets: number, previousSets: readonly number[]): Deload {
  const reference = baseline(previousSets);
  const ratio = reference ? sets / reference : null;
  return { deload: reference !== null && reference >= DELOAD_MIN_BASELINE_SETS && ratio !== null && ratio < DELOAD_RATIO, sets, baselineSets: reference, ratio };
}

export function dataQuality(exposures: readonly Exposure[], records: readonly PrEvent[]): DataQuality {
  const sets = exposures.flatMap((exposure) => exposure.sets.map((set) => ({ set, loaded: exposure.type !== 'duration' && exposure.type !== 'distance_duration' })));
  const working = sets.filter(({ set }) => isWorking(set));
  return {
    workingSets: working.length,
    probableWarmups: sets.filter(({ set }) => set.probableWarmup).length,
    setsMissingRpe: working.filter(({ set, loaded }) => loaded && set.rpe === null).length,
    setsMissingLoad: working.filter(({ set, loaded }) => loaded && set.loadKg === null).length,
    heldPrs: records.filter((pr) => pr.status === 'held').length,
    rejectedPrs: records.filter((pr) => pr.status === 'rejected').length,
  };
}
