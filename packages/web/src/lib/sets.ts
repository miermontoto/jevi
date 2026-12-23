// cómo se lee una serie: su peso (con signo si es lastre o asistencia) por sus repeticiones, su distancia o su tiempo
import type { ClassifiedSet, ExerciseType } from '@jevi/contracts';
import { m } from '$lib/paraglide/messages';
import { decimal } from '$lib/nutrition';
import type { SetKind } from '$lib/training';

const SEPARATOR = ' · ';
const M_PER_KM = 1000;
const S_PER_MINUTE = 60;
const CLOCK_DIGITS = 2;
const SIGN: Partial<Record<ExerciseType, string>> = { bodyweight_reps: '+', bodyweight_assisted_reps: '−' };

export const SET_KIND_LABELS: Record<SetKind, { short: () => string; long: () => string }> = {
  warmup: { short: m.set_warmup_short, long: m.set_warmup },
  dropset: { short: m.set_dropset_short, long: m.set_dropset },
  failure: { short: m.set_failure_short, long: m.set_failure },
};

const clock = (seconds: number): string => `${Math.floor(seconds / S_PER_MINUTE)}:${String(Math.round(seconds % S_PER_MINUTE)).padStart(CLOCK_DIGITS, '0')}`;
const distance = (meters: number): string => (meters < M_PER_KM ? m.set_distance_m({ meters: decimal(meters) }) : m.set_distance_km({ km: decimal(meters / M_PER_KM) }));

export function setText(set: ClassifiedSet, type: ExerciseType): string {
  const weight = set.weightKg ? `${SIGN[type] ?? ''}${m.weight_value({ kg: decimal(set.weightKg) })}` : null;
  const reps = set.reps === null ? weight : weight ? m.set_weight_reps({ weight, reps: set.reps }) : m.set_reps({ reps: set.reps });
  const parts = [reps, set.distanceM ? distance(set.distanceM) : null, set.durationS ? clock(set.durationS) : null].filter((part) => part !== null);
  return parts.join(SEPARATOR) || '–';
}
