// series fraccionarias por músculo y semana iso (principal 1, secundario 0,5, por el peso de cada serie) frente a los
// umbrales de volumen sembrados de las guías de renaissance periodization (series duras por semana)
import { MUSCLE_GROUPS, type MuscleGroup, type VolumeLandmarks, type VolumeZone } from '@jevi/contracts';
import type { Exposure } from './exposures.js';

export const PRIMARY_SHARE = 1;
export const SECONDARY_SHARE = 0.5;

// semilla aproximada de rp; espalda (lats y upper_back) y deltoides comparten los suyos
export const RP_LANDMARKS: Readonly<Record<MuscleGroup, VolumeLandmarks>> = {
  chest: { mv: 4, mev: 6, mavLow: 12, mavHigh: 20, mrv: 22 },
  lats: { mv: 4, mev: 8, mavLow: 12, mavHigh: 20, mrv: 25 },
  upper_back: { mv: 4, mev: 8, mavLow: 12, mavHigh: 20, mrv: 25 },
  traps: { mv: 0, mev: 0, mavLow: 12, mavHigh: 20, mrv: 26 },
  lower_back: { mv: 0, mev: 0, mavLow: 4, mavHigh: 8, mrv: 12 },
  shoulders: { mv: 0, mev: 6, mavLow: 12, mavHigh: 20, mrv: 26 },
  biceps: { mv: 4, mev: 8, mavLow: 14, mavHigh: 20, mrv: 26 },
  triceps: { mv: 4, mev: 6, mavLow: 10, mavHigh: 14, mrv: 18 },
  forearms: { mv: 0, mev: 2, mavLow: 6, mavHigh: 14, mrv: 20 },
  abdominals: { mv: 0, mev: 0, mavLow: 16, mavHigh: 20, mrv: 25 },
  quadriceps: { mv: 6, mev: 8, mavLow: 12, mavHigh: 18, mrv: 20 },
  hamstrings: { mv: 3, mev: 6, mavLow: 10, mavHigh: 16, mrv: 20 },
  glutes: { mv: 0, mev: 0, mavLow: 4, mavHigh: 12, mrv: 16 },
  calves: { mv: 6, mev: 8, mavLow: 12, mavHigh: 16, mrv: 20 },
  abductors: { mv: 0, mev: 0, mavLow: 4, mavHigh: 8, mrv: 12 },
  adductors: { mv: 0, mev: 0, mavLow: 4, mavHigh: 8, mrv: 12 },
  neck: { mv: 0, mev: 0, mavLow: 4, mavHigh: 8, mrv: 12 },
};

const MUSCLES: ReadonlySet<string> = new Set(MUSCLE_GROUPS);
const isMuscle = (value: string): value is MuscleGroup => MUSCLES.has(value);

export function volumeZone(sets: number, { mv, mev, mavHigh, mrv }: VolumeLandmarks): VolumeZone {
  if (sets < mv || (sets <= 0 && mv > 0)) return 'under';
  if (sets < mev || sets <= 0) return 'maintenance';
  if (sets <= mavHigh) return 'productive';
  return sets <= mrv ? 'high' : 'over';
}

export interface MuscleTally {
  sets: number;
  hevy_derived: boolean;
}

// series fraccionarias de unas exposiciones por músculo (sin plantilla o sin músculo conocido no suman)
export function tallyMuscles(exposures: readonly Exposure[]): Map<MuscleGroup, MuscleTally> {
  const tally = new Map<MuscleGroup, MuscleTally>();
  const add = (muscle: string, sets: number, hevy: boolean) => {
    if (!isMuscle(muscle) || sets <= 0) return;
    const current = tally.get(muscle) ?? { sets: 0, hevy_derived: false };
    tally.set(muscle, { sets: current.sets + sets, hevy_derived: current.hevy_derived || hevy });
  };
  exposures.forEach((exposure) => {
    const sets = exposure.sets.reduce((acc, set) => acc + set.factor, 0);
    const template = exposure.template;
    if (!template) return;
    add(template.primary, sets * PRIMARY_SHARE, exposure.hevy_derived);
    template.secondary.filter((muscle) => muscle !== template.primary).forEach((muscle) => add(muscle, sets * SECONDARY_SHARE, exposure.hevy_derived));
  });
  return tally;
}
