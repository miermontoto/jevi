// los ejercicios del titular para la web (no son un bundle: ningún agente los lee): la lista con su mejor e1rm y sus
// últimas sesiones, y la historia entera de uno con sus series, sus récords y su doble progresión. las mismas fórmulas
// y el mismo redondeo que los bundles
import type { ExerciseHistory, ExerciseListItem } from '@jevi/contracts';
import { DIGITS, recordValue, roundOrNull } from './bundles/context.js';
import { byTemplate, exposuresOf, type Exposure } from './training/exposures.js';
import { progressionFor } from './training/progression.js';
import { personalRecords } from './training/prs.js';
import type { History } from './types.js';

// sesiones con e1rm que dibuja la línea de cada fila de la lista
export const EXERCISE_RECENT_POINTS = 12;

const bestOf = (exposures: readonly Exposure[]): number | null => exposures.reduce<number | null>((best, { best: e }) => (e && (best === null || e.kg > best) ? e.kg : best), null);

/** todos los ejercicios con alguna exposición hasta `asOf`, del último entrenado al más antiguo */
export function exerciseList(history: History, asOf: string): ExerciseListItem[] {
  return [...byTemplate(exposuresOf(history, asOf))]
    .map(([templateId, group]) => {
      const last = group.at(-1)!;
      return {
        templateId,
        title: last.title,
        sessions: group.length,
        lastDate: last.date,
        bestE1rmKg: roundOrNull(bestOf(group), DIGITS.e1rm),
        recentE1rmKg: group.flatMap((e) => (e.best ? [roundOrNull(e.best.kg, DIGITS.e1rm)!] : [])).slice(-EXERCISE_RECENT_POINTS),
        startMs: last.startMs,
      };
    })
    .sort((a, b) => b.startMs - a.startMs || a.title.localeCompare(b.title))
    .map(({ startMs: _start, ...item }) => item);
}

/** la historia de un ejercicio hasta `asOf`, de la sesión más reciente a la más antigua; null si nunca se hizo */
export function exerciseHistory(history: History, asOf: string, templateId: string): ExerciseHistory | null {
  const group = byTemplate(exposuresOf(history, asOf)).get(templateId);
  if (!group) return null;
  const titles = new Map(history.workouts.map((workout) => [workout.id, workout.title]));
  const range = history.repRanges.find((r) => r.templateId === templateId);
  const event = range ? progressionFor(group, range) : null;
  const last = group.at(-1)!;
  return {
    templateId,
    title: last.title,
    type: last.type,
    bestE1rmKg: roundOrNull(bestOf(group), DIGITS.e1rm),
    records: personalRecords(group).map(recordValue).reverse(),
    progression: event && (({ hevy_derived: _hevy, ...value }) => value)(event),
    sessions: group
      .map((exposure) => ({
        workoutId: exposure.workoutId,
        workoutTitle: titles.get(exposure.workoutId) ?? '',
        date: exposure.date,
        bestE1rmKg: roundOrNull(exposure.best?.kg, DIGITS.e1rm),
        sets: exposure.sets.map((set) => ({ ...set, loadKg: roundOrNull(set.loadKg, DIGITS.kg), e1rmKg: roundOrNull(set.e1rmKg, DIGITS.e1rm) })),
      }))
      .reverse(),
  };
}
