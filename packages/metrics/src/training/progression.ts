// doble progresión: con todas las series efectivas en lo alto del rango a rpe ≤ 8 durante 2 exposiciones seguidas con
// el mismo peso anotado, +2,5 kg (o 2,5 kg menos de asistencia); donde la carga no se puede cambiar (solo
// repeticiones, o asistencia ya en 0), +1 repetición. sin rpe anotado no se puede comprobar: se espera
import type { Progression, ProgressionHold, RoutineEvidenceSession } from '@jevi/contracts';
import type { History, RepRangeInput } from '../types.js';
import { byTemplate, exposuresOf, type Exposure } from './exposures.js';
import { isWorking } from './sets.js';

export const PROGRESSION_EXPOSURES = 2;
export const PROGRESSION_MAX_RPE = 8;
export const LOAD_STEP_KG = 2.5;
const LOAD_EPSILON = 1e-6;
const ASSISTED = 'bodyweight_assisted_reps';
const REPS_ONLY = 'reps_only';

export interface ProgressionEvent extends Progression {
  hevy_derived: boolean;
}

// el peso anotado de referencia: el mayor (o la menor asistencia), 0 sin peso
const workingWeight = (exposure: Exposure): number => {
  const weights = exposure.sets.filter(isWorking).map((set) => set.weightKg ?? 0);
  return exposure.type === ASSISTED ? Math.min(...weights) : Math.max(...weights);
};

// por qué una exposición no cumple (null si cumple)
function holdOf(exposure: Exposure, range: RepRangeInput): ProgressionHold | null {
  const working = exposure.sets.filter(isWorking);
  if (!working.length) return 'no_working_sets';
  if (working.some((set) => (set.reps ?? 0) < range.max)) return 'below_top';
  if (working.some((set) => set.rpe === null)) return 'rpe_missing';
  return working.some((set) => set.rpe! > PROGRESSION_MAX_RPE) ? 'rpe_high' : null;
}

// la propuesta para un ejercicio con rango, mirando sus últimas exposiciones (cronológicas)
export function progressionFor(exposures: readonly Exposure[], range: RepRangeInput): ProgressionEvent | null {
  const last = exposures.slice(-PROGRESSION_EXPOSURES);
  const latest = last.at(-1);
  if (!latest) return null;
  const base = {
    templateId: latest.templateId,
    title: latest.title,
    repMin: range.min,
    repMax: range.max,
    hevy_derived: range.hevy_derived || last.some((exposure) => exposure.hevy_derived),
  };
  const hold = (reason: ProgressionHold): ProgressionEvent => ({ ...base, status: 'hold', reason, action: null, fromKg: null, toKg: null, reps: null });
  const reason = [...last].reverse().map((exposure) => holdOf(exposure, range)).find((r) => r !== null);
  if (reason) return hold(reason);
  if (last.length < PROGRESSION_EXPOSURES) return hold('one_exposure');
  const [first, from] = last.map(workingWeight) as [number, number];
  if (Math.abs(first - from) > LOAD_EPSILON) return hold('load_changed');

  const done = { ...base, status: 'progress' as const, reason: null };
  const addRep = { ...done, action: 'add_rep' as const, fromKg: null, toKg: null, reps: range.max + 1 };
  if (latest.type === REPS_ONLY) return addRep;
  if (latest.type === ASSISTED) return from > 0 ? { ...done, action: 'reduce_assistance', fromKg: from, toKg: Math.max(0, from - LOAD_STEP_KG), reps: null } : addRep;
  return { ...done, action: 'add_load', fromKg: from, toKg: from + LOAD_STEP_KG, reps: null };
}

export interface RoutineProgression<R extends RepRangeInput> {
  range: R;
  progression: ProgressionEvent;
  // el entreno de la última exposición: con la rutina y el ejercicio, identifica la propuesta
  workoutId: string;
  // las exposiciones que la justifican, con sus series efectivas
  sessions: RoutineEvidenceSession[];
}

/** la doble progresión de cada rango (uno por ejercicio de una rutina) sobre las exposiciones hasta `asOf`: solo los
 *  que progresan, con su evidencia */
export function routineProgressions<R extends RepRangeInput>(history: History, asOf: string, ranges: readonly R[]): RoutineProgression<R>[] {
  const groups = byTemplate(exposuresOf(history, asOf));
  return ranges.flatMap((range) => {
    const group = groups.get(range.templateId) ?? [];
    const progression = progressionFor(group, range);
    if (progression?.status !== 'progress') return [];
    const last = group.slice(-PROGRESSION_EXPOSURES);
    const sessions = last.map((exposure) => ({ date: exposure.date, sets: exposure.sets.filter(isWorking).map(({ weightKg, reps, rpe }) => ({ weightKg, reps, rpe })) }));
    return [{ range, progression, workoutId: last.at(-1)!.workoutId, sessions }];
  });
}
