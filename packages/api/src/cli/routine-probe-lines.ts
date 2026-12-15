// las líneas que imprime probe-routine: el resultado y la forma de la rutina, solo claves y recuentos (nunca valores,
// títulos ni pesos)
import type { RoutineKeys, RoutineProbe } from '../services/routines.js';
import { HEVY_PROBE_TITLE_MARK } from '../constants.js';

const list = (keys: readonly string[]) => `[${keys.join(', ')}]`;
const shapeLines = (label: string, keys: RoutineKeys): string[] => [
  `${label}: rutina ${list(keys.routine)}; notes ${keys.notes ? 'presentes' : 'ausentes'}`,
  ...keys.exercises.map((exercise, i) => `${label}: ejercicio ${i + 1}: ${exercise.sets} series; claves ${list(exercise.keys)}; series ${list(exercise.setKeys)}`),
];
const HINTS: Partial<Record<RoutineProbe['result'], string>> = {
  not_found: 'ningún enlace activo (o más de uno) tiene esa rutina: espera a que la sync relea las rutinas',
  unmarked: `--put solo escribe en una rutina con ${HEVY_PROBE_TITLE_MARK} en el título`,
  written: 'deshacer: la copia es desechable, bórrala en hevy (restore-routine enviaría este mismo cuerpo)',
};

export const routineProbeLines = (probe: RoutineProbe): string[] => [
  `probe-routine: ${probe.result}`,
  ...('before' in probe ? shapeLines('antes', probe.before) : []),
  ...(probe.result === 'written' ? [...(probe.after ? shapeLines('después', probe.after) : ['después: sin re-GET legible']), `deriva: ${probe.drift?.length ? probe.drift.join(', ') : probe.drift ? 'ninguna' : '—'}`] : []),
  ...(HINTS[probe.result] ? [HINTS[probe.result]!] : []),
];
