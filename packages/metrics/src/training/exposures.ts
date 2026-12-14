// exposiciones: cada vez que un ejercicio aparece en un entreno, con sus series clasificadas y su mejor e1rm. el
// peso corporal de la fecha entra en las cargas de los ejercicios de peso corporal (y su hevy_derived con él)
import type { ClassifiedSet, E1rmMethod, ExerciseType } from '@jevi/contracts';
import type { History, TemplateInput, WeightInput, WorkoutInput } from '../types.js';
import { bestE1rm, classifySets, usesBodyweight } from './sets.js';

const DEFAULT_TYPE: ExerciseType = 'weight_reps';

export interface Exposure {
  workoutId: string;
  date: string;
  startMs: number;
  templateId: string;
  title: string;
  type: ExerciseType;
  template: TemplateInput | null;
  sets: ClassifiedSet[];
  best: { kg: number; method: E1rmMethod } | null;
  hevy_derived: boolean;
}

// el peso que contaba ese día en `weights` (por fecha): el último hasta la fecha o, sin ninguno antes, el primero
export function bodyweightOn(weights: readonly WeightInput[], date: string): WeightInput | null {
  let lo = 0;
  let hi = weights.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (weights[mid]!.date <= date) lo = mid + 1;
    else hi = mid;
  }
  return weights[lo - 1] ?? weights[0] ?? null;
}

const byStart = (a: WorkoutInput, b: WorkoutInput) => a.startMs - b.startMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// exposiciones de los entrenos hasta `asOf`, en orden cronológico
export function exposuresOf(history: History, asOf: string): Exposure[] {
  const templates = new Map(history.templates.map((template) => [template.id, template]));
  const weights = [...history.weights].sort((a, b) => (a.date < b.date ? -1 : 1));
  return history.workouts
    .filter((workout) => workout.date <= asOf)
    .sort(byStart)
    .flatMap((workout) =>
      workout.exercises.map((exercise): Exposure => {
        const template = templates.get(exercise.templateId) ?? null;
        const type = template?.type ?? DEFAULT_TYPE;
        const bodyweight = usesBodyweight(type) ? bodyweightOn(weights, workout.date) : null;
        const sets = classifySets(exercise.sets, type, bodyweight?.kg ?? null);
        return {
          workoutId: workout.id,
          date: workout.date,
          startMs: workout.startMs,
          templateId: exercise.templateId,
          title: exercise.title || template?.title || exercise.templateId,
          type,
          template,
          sets,
          best: bestE1rm(sets),
          hevy_derived: workout.hevy_derived || (template?.hevy_derived ?? false) || (bodyweight?.hevy_derived ?? false),
        };
      }),
    );
}

// exposiciones agrupadas por ejercicio, cada grupo en orden cronológico
export function byTemplate(exposures: readonly Exposure[]): Map<string, Exposure[]> {
  const groups = new Map<string, Exposure[]>();
  exposures.forEach((exposure) => {
    const group = groups.get(exposure.templateId);
    if (group) group.push(exposure);
    else groups.set(exposure.templateId, [exposure]);
  });
  return groups;
}
