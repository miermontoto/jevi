// lo que las tools de hevy enseñan a un agente (solo pasada la puerta de ia de hevy): el historial de un ejercicio
// y las rutinas, leídos del payload guardado de cada entreno y rutina. una forma que no se entiende se salta, nunca
// tumba la tool; los títulos llegan recortados y sin caracteres de control
import { z } from 'zod';
import { localDate } from '@jevi/contracts';
import { listHevyRoutines, listHevyWorkouts } from '../../queries/hevy.js';
import { AGENT_TEXT_MAX, HEVY_HISTORY } from '../../constants.js';
import { oneLine } from './untrusted.js';

const num = z.number().finite().nullish();
const setSchema = z
  .object({ type: z.string().nullish(), weight_kg: num, reps: num, rpe: num, distance_meters: num, duration_seconds: num, rep_range: z.object({ start: num, end: num }).nullish() })
  .passthrough();
const exerciseSchema = z
  .object({ exercise_template_id: z.string(), title: z.string().nullish(), rest_seconds: num, sets: z.array(setSchema).nullish() })
  .passthrough();
const payloadSchema = z.object({ exercises: z.array(exerciseSchema).nullish() }).passthrough();

type HevySet = z.infer<typeof setSchema>;
type HevyExercise = z.infer<typeof exerciseSchema>;

export interface AgentSet {
  type: string | null;
  weightKg: number | null;
  reps: number | null;
  rpe: number | null;
  durationSeconds: number | null;
  distanceMeters: number | null;
  repRange: { start: number | null; end: number | null } | null;
}

const setView = (set: HevySet): AgentSet => ({
  type: oneLine(set.type, AGENT_TEXT_MAX.name),
  weightKg: set.weight_kg ?? null,
  reps: set.reps ?? null,
  rpe: set.rpe ?? null,
  durationSeconds: set.duration_seconds ?? null,
  distanceMeters: set.distance_meters ?? null,
  repRange: set.rep_range ? { start: set.rep_range.start ?? null, end: set.rep_range.end ?? null } : null,
});

const exercisesOf = (payloadJson: string | null): HevyExercise[] => {
  const parsed = payloadSchema.safeParse(JSON.parse(payloadJson ?? '{}'));
  return parsed.success ? (parsed.data.exercises ?? []) : [];
};

export interface ExerciseSession {
  date: string;
  sets: AgentSet[];
}

/** las últimas sesiones de un ejercicio (por su plantilla de hevy), de la más reciente a la más antigua */
export function exerciseHistory(userId: number, templateId: string, sessions: number, timeZone: string): ExerciseSession[] {
  return listHevyWorkouts(userId, HEVY_HISTORY.scanWorkouts)
    .flatMap((workout) =>
      exercisesOf(workout.payloadJson)
        .filter((exercise) => exercise.exercise_template_id === templateId)
        .map((exercise) => ({ date: workout.startTime ? localDate(workout.startTime.getTime(), timeZone) : '', sets: (exercise.sets ?? []).map(setView) })),
    )
    .slice(0, sessions);
}

export interface RoutineExercise {
  templateId: string;
  title: string | null;
  restSeconds: number | null;
  sets: AgentSet[];
}

export interface RoutineView {
  id: string;
  title: string | null;
  exercises: RoutineExercise[];
}

const exerciseView = (exercise: HevyExercise): RoutineExercise => ({
  templateId: exercise.exercise_template_id,
  title: oneLine(exercise.title, AGENT_TEXT_MAX.name),
  restSeconds: exercise.rest_seconds ?? null,
  sets: (exercise.sets ?? []).map(setView),
});

/** todas las rutinas con sus ejercicios, o solo la de `id` con sus series */
export function routines(userId: number, id?: string): RoutineView[] {
  return listHevyRoutines(userId)
    .filter((routine) => id === undefined || routine.id === id)
    .map((routine) => ({
      id: routine.id,
      title: oneLine(routine.title, AGENT_TEXT_MAX.name),
      exercises: exercisesOf(routine.payloadJson).map((exercise) => (id === undefined ? { ...exerciseView(exercise), sets: [] } : exerciseView(exercise))),
    }));
}
