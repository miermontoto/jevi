// entradas del motor: lo que la api lee de la db (o el generador sintético produce), ya en fechas locales. cada
// entrada con origen lleva su hevy_derived, que se propaga a todo lo que se calcule con ella
import type { BodyProfile, DayStatus, ExerciseType, Goal, SetType } from '@jevi/contracts';

export interface SetInput {
  type: SetType;
  weightKg: number | null;
  reps: number | null;
  rpe: number | null;
  durationS: number | null;
  distanceM: number | null;
}

export interface ExerciseInput {
  templateId: string;
  title: string;
  sets: SetInput[];
}

export interface WorkoutInput {
  id: string;
  title: string;
  // día local del inicio
  date: string;
  startMs: number;
  durationMin: number;
  exercises: ExerciseInput[];
  hevy_derived: boolean;
}

export interface TemplateInput {
  id: string;
  title: string;
  type: ExerciseType;
  primary: string;
  secondary: string[];
  hevy_derived: boolean;
}

// rango de repeticiones de la rutina para un ejercicio (la doble progresión lo necesita)
export interface RepRangeInput {
  templateId: string;
  min: number;
  max: number;
  hevy_derived: boolean;
}

// el peso que cuenta de cada día (manual > dispositivo > hevy)
export interface WeightInput {
  date: string;
  kg: number;
  hevy_derived: boolean;
}

// solo los días con algo registrado o declarado: el resto no está registrado (nunca cero)
export interface DayInput {
  date: string;
  status: Exclude<DayStatus, 'unlogged'>;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface History {
  profile: BodyProfile;
  templates: TemplateInput[];
  repRanges: RepRangeInput[];
  workouts: WorkoutInput[];
  weights: WeightInput[];
  days: DayInput[];
}

export interface BuildOptions {
  // hoy en la zona del titular: nada posterior cuenta
  asOf: string;
  goal: Goal;
}
