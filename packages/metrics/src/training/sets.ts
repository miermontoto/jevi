// series: clase y peso en el volumen, carga (weight_kg o peso corporal ± lastre) y e1rm (rts con rpe; si no, epley
// con tope de 12 repeticiones)
import type { ClassifiedSet, E1rmMethod, ExerciseType, SetType } from '@jevi/contracts';
import type { SetInput } from '../types.js';

export const SET_FACTOR: Readonly<Record<SetType, number>> = { warmup: 0, normal: 1, failure: 1, dropset: 0.5 };
// una serie de fallo sin rpe anotado es rpe 10
export const FAILURE_RPE = 10;
// calentamiento probable: una normal antes de la primera con la carga máxima y por debajo del 60 % de ella
export const PROBABLE_WARMUP_RATIO = 0.6;

// tabla rts (tuchscherer): % del 1rm por repeticiones efectivas (reps + 10 − rpe) de 1 a 15,5 en pasos de 0,5
const RTS_PCT = [
  100, 97.8, 95.5, 93.9, 92.2, 90.7, 89.2, 87.8, 86.3, 85, 83.7, 82.4, 81.1, 79.9, 78.6, 77.4, 76.2, 75.1, 73.9, 72.3, 70.7, 69.4, 68, 66.7, 65.3,
  64, 62.6, 61.3, 59.9, 58.6,
] as const;
export const RTS_RPE = { min: 6.5, max: 10 } as const;
export const E1RM_MAX_REPS = 12;
const RTS_STEP = 0.5;
const PCT = 100;
const EPLEY_DIVISOR = 30;

// tipos que suman el peso corporal: con lastre (+), asistido (−) o solo repeticiones
const BODYWEIGHT_PLUS: ReadonlySet<ExerciseType> = new Set(['reps_only', 'bodyweight_reps']);
const BODYWEIGHT_ASSISTED: ExerciseType = 'bodyweight_assisted_reps';
const UNLOADED: ReadonlySet<ExerciseType> = new Set(['duration', 'distance_duration']);

// carga de una serie en kg; null si el tipo no tiene carga o falta el peso corporal que la define
export function setLoad(type: ExerciseType, weightKg: number | null, bodyweightKg: number | null): number | null {
  if (UNLOADED.has(type)) return null;
  if (BODYWEIGHT_PLUS.has(type)) return bodyweightKg === null ? null : bodyweightKg + (weightKg ?? 0);
  if (type === BODYWEIGHT_ASSISTED) return bodyweightKg === null ? null : Math.max(0, bodyweightKg - (weightKg ?? 0));
  return weightKg;
}

// las cargas de un tipo dependen del peso corporal (y heredan su hevy_derived)
export const usesBodyweight = (type: ExerciseType): boolean => BODYWEIGHT_PLUS.has(type) || type === BODYWEIGHT_ASSISTED;

const rtsPct = (reps: number, rpe: number): number | null => {
  const at = (reps + RTS_RPE.max - rpe - 1) / RTS_STEP;
  const lo = Math.floor(at);
  const low = RTS_PCT[lo];
  const high = RTS_PCT[lo + 1] ?? low;
  return low === undefined || high === undefined ? null : low + (high - low) * (at - lo);
};

export function e1rm(loadKg: number, reps: number, rpe: number | null): { kg: number; method: E1rmMethod } | null {
  if (loadKg <= 0 || reps < 1) return null;
  if (rpe !== null && rpe >= RTS_RPE.min && rpe <= RTS_RPE.max && reps <= E1RM_MAX_REPS) {
    const pct = rtsPct(reps, rpe);
    if (pct) return { kg: (loadKg * PCT) / pct, method: 'rts' };
  }
  const capped = Math.min(reps, E1RM_MAX_REPS);
  return { kg: capped === 1 ? loadKg : loadKg * (1 + capped / EPLEY_DIVISOR), method: 'epley' };
}

export const effectiveRpe = (set: SetInput): number | null => set.rpe ?? (set.type === 'failure' ? FAILURE_RPE : null);

// serie efectiva: cuenta entera en volumen y entra en e1rm y en la doble progresión
export const isWorking = (set: ClassifiedSet): boolean => set.factor === 1;

// clasifica las series de un ejercicio de una sesión, en orden
export function classifySets(sets: readonly SetInput[], type: ExerciseType, bodyweightKg: number | null): ClassifiedSet[] {
  const loads = sets.map((set) => setLoad(type, set.weightKg, bodyweightKg));
  const candidates = loads.filter((load, i): load is number => load !== null && sets[i]!.type !== 'warmup');
  const top = candidates.length ? Math.max(...candidates) : null;
  const firstTop = top === null ? -1 : loads.findIndex((load, i) => load === top && sets[i]!.type !== 'warmup');
  return sets.map((set, index) => {
    const loadKg = loads[index]!;
    const probableWarmup = set.type === 'normal' && top !== null && loadKg !== null && index < firstTop && loadKg < top * PROBABLE_WARMUP_RATIO;
    const factor = probableWarmup ? 0 : SET_FACTOR[set.type];
    const rpe = effectiveRpe(set);
    const estimate = factor === 1 && loadKg !== null && set.reps !== null ? e1rm(loadKg, set.reps, rpe) : null;
    return { index, type: set.type, factor, probableWarmup, weightKg: set.weightKg, loadKg, reps: set.reps, rpe, durationS: set.durationS, distanceM: set.distanceM, e1rmKg: estimate?.kg ?? null, method: estimate?.method ?? null };
  });
}

// la mejor estimación de 1rm de una sesión del ejercicio
export function bestE1rm(sets: readonly ClassifiedSet[]): { kg: number; method: E1rmMethod } | null {
  return sets.reduce<{ kg: number; method: E1rmMethod } | null>(
    (best, set) => (set.e1rmKg !== null && set.method !== null && (!best || set.e1rmKg > best.kg) ? { kg: set.e1rmKg, method: set.method } : best),
    null,
  );
}
