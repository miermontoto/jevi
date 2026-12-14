// récords de e1rm por ejercicio. la primera exposición es la referencia; superar el mejor confirmado es récord, salvo
// un salto de más del 15 %, que queda retenido hasta que una de las 3 exposiciones siguientes llegue al 95 % de él
// (confirmado) o caduca (rechazado: probable error de registro, el mejor no cambia)
import type { PersonalRecord } from '@jevi/contracts';
import type { Exposure } from './exposures.js';

export const PR_JUMP_RATIO = 0.15;
export const PR_CONFIRM_RATIO = 0.95;
export const PR_CONFIRM_WINDOW = 3;
const PCT = 100;

export interface PrEvent extends PersonalRecord {
  workoutId: string;
  hevy_derived: boolean;
}

interface Held {
  exposure: Exposure;
  kg: number;
  previousKg: number;
  // exposiciones posteriores vistas sin confirmarlo
  seen: number;
}

const record = (exposure: Exposure, kg: number, previousKg: number | null, status: PrEvent['status'], resolvedOn: string | null, hevy: boolean): PrEvent => ({
  templateId: exposure.templateId,
  title: exposure.title,
  date: exposure.date,
  e1rmKg: kg,
  previousKg,
  jumpPct: previousKg ? ((kg - previousKg) / previousKg) * PCT : null,
  status,
  resolvedOn,
  workoutId: exposure.workoutId,
  hevy_derived: hevy,
});

// récords de las exposiciones de un ejercicio (cronológicas); un retenido sin resolver sale como held
export function personalRecords(exposures: readonly Exposure[]): PrEvent[] {
  const events: PrEvent[] = [];
  let best: number | null = null;
  let held: Held | null = null;
  for (const exposure of exposures) {
    const kg = exposure.best?.kg;
    if (kg === undefined) continue;
    if (held) {
      if (kg >= held.kg * PR_CONFIRM_RATIO) {
        events.push(record(held.exposure, held.kg, held.previousKg, 'confirmed', exposure.date, held.exposure.hevy_derived || exposure.hevy_derived));
        best = held.kg;
        held = null;
      } else if (++held.seen >= PR_CONFIRM_WINDOW) {
        events.push(record(held.exposure, held.kg, held.previousKg, 'rejected', exposure.date, held.exposure.hevy_derived || exposure.hevy_derived));
        held = null;
      }
    }
    if (best === null) {
      best = kg;
      continue;
    }
    if (kg <= best) continue;
    if (kg > best * (1 + PR_JUMP_RATIO)) {
      if (!held || kg > held.kg) held = { exposure, kg, previousKg: best, seen: 0 };
      continue;
    }
    events.push(record(exposure, kg, best, 'confirmed', exposure.date, exposure.hevy_derived));
    best = kg;
  }
  if (held) events.push(record(held.exposure, held.kg, held.previousKg, 'held', null, held.exposure.hevy_derived));
  return events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
