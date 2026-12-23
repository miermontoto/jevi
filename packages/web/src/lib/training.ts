// lo que calculan las pantallas de entreno a partir de la api: entrenos por mes o de una semana, la búsqueda de
// ejercicios, el número de cada serie y los puntos de la gráfica de un periodo
import type { ClassifiedSet, ExerciseListItem, ExerciseSession } from '@jevi/contracts';

interface Started {
  startTime: number;
}

export interface MonthGroup<T> {
  month: string;
  items: T[];
}

/** los entrenos (ya en orden) partidos por mes, con el nombre que les da `monthOf` */
export function byMonth<T extends Started>(workouts: readonly T[], monthOf: (ms: number) => string): MonthGroup<T>[] {
  const groups: MonthGroup<T>[] = [];
  workouts.forEach((workout) => {
    const month = monthOf(workout.startTime);
    const last = groups.at(-1);
    if (last?.month === month) last.items.push(workout);
    else groups.push({ month, items: [workout] });
  });
  return groups;
}

/** los que empiezan entre dos fechas locales, incluidas */
export const startedWithin = <T extends Started>(workouts: readonly T[], from: string, to: string, dateOf: (ms: number) => string): T[] =>
  workouts.filter((workout) => {
    const date = dateOf(workout.startTime);
    return date >= from && date <= to;
  });

const MARKS_RE = /\p{M}/gu;
const fold = (text: string): string => text.normalize('NFD').replace(MARKS_RE, '').toLowerCase();

/** los ejercicios cuyo nombre contiene cada palabra buscada, sin mirar mayúsculas ni tildes */
export function searchExercises<T extends Pick<ExerciseListItem, 'title'>>(exercises: readonly T[], search: string): T[] {
  const words = fold(search).split(/\s+/).filter(Boolean);
  return exercises.filter(({ title }) => {
    const name = fold(title);
    return words.every((word) => name.includes(word));
  });
}

export type SetKind = 'warmup' | 'dropset' | 'failure';
export interface NumberedSet {
  set: ClassifiedSet;
  // las efectivas cuentan 1, 2, 3…; un calentamiento o una descendente, no
  number: number | null;
  kind: SetKind | null;
}

const kindOf = (set: ClassifiedSet): SetKind | null => (set.probableWarmup ? 'warmup' : set.type === 'normal' ? null : set.type);

export function numberSets(sets: readonly ClassifiedSet[]): NumberedSet[] {
  let count = 0;
  return sets.map((set) => ({ set, kind: kindOf(set), number: set.factor === 1 ? ++count : null }));
}

/** el mejor e1rm de cada sesión desde `from` (todas sin él), en orden cronológico; las sesiones vienen al revés */
export const e1rmPoints = (sessions: readonly Pick<ExerciseSession, 'date' | 'bestE1rmKg'>[], from: string | null): { date: string; value: number }[] =>
  sessions.flatMap(({ date, bestE1rmKg }) => (bestE1rmKg === null || (from && date < from) ? [] : [{ date, value: bestE1rmKg }])).reverse();
