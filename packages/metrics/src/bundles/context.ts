// lo que comparten los tres bundles, calculado una vez hasta la fecha de corte: exposiciones por ejercicio, récords,
// tendencia de peso, el tdee semanal y la cadena de objetivos. y el redondeo con el que los números salen al bundle
// (el evaluador compara contra ellos con un 1 % de margen)
import type { DayIntake, Goal, MacroTargets } from '@jevi/contracts';
import { targetChain, type TargetPoint } from '../body/targets.js';
import { tdeeWeeks, type TdeeRun } from '../body/tdee.js';
import { byDate, weightTrend, type TrendPoint } from '../body/weight.js';
import { round } from '../stats.js';
import { byTemplate, exposuresOf, type Exposure } from '../training/exposures.js';
import { personalRecords, type PrEvent } from '../training/prs.js';
import type { DayInput, History, RepRangeInput, WeightInput } from '../types.js';

export const DIGITS = { kcal: 0, grams: 1, kg: 2, e1rm: 1, sets: 1, pct: 2, ratio: 3 } as const;

export interface Context {
  history: History;
  cutoff: string;
  exposures: Exposure[];
  groups: Map<string, Exposure[]>;
  records: Map<string, PrEvent[]>;
  ranges: Map<string, RepRangeInput>;
  weights: WeightInput[];
  trend: TrendPoint[];
  tdee: TdeeRun;
  chain: TargetPoint[];
}

export function contextOf(history: History, cutoff: string, goal: Goal): Context {
  const exposures = exposuresOf(history, cutoff);
  const groups = byTemplate(exposures);
  const weights = byDate(history.weights.filter((weight) => weight.date <= cutoff));
  const trend = weightTrend(weights);
  const tdee = tdeeWeeks(history.days, weights, history.profile, cutoff);
  return {
    history,
    cutoff,
    exposures,
    groups,
    records: new Map([...groups].map(([id, group]) => [id, personalRecords(group)])),
    ranges: new Map(history.repRanges.map((range) => [range.templateId, range])),
    weights,
    trend,
    tdee,
    chain: targetChain(tdee, trend, goal, history.profile),
  };
}

export const roundTargets = (t: MacroTargets): MacroTargets => ({
  ...t,
  ratePctPerWeek: round(t.ratePctPerWeek, DIGITS.pct),
  tdeeKcal: round(t.tdeeKcal, DIGITS.kcal),
  weightKg: round(t.weightKg, DIGITS.kg),
  floorKcal: round(t.floorKcal, DIGITS.kcal),
  proteinG: round(t.proteinG, DIGITS.grams),
  proteinMinG: round(t.proteinMinG, DIGITS.grams),
  proteinMaxG: round(t.proteinMaxG, DIGITS.grams),
  fatG: round(t.fatG, DIGITS.grams),
  carbsG: round(t.carbsG, DIGITS.grams),
});

// lo registrado de un día; sin registrar, sin cantidades
export const dayIntakeOf = (date: string, day: DayInput | undefined): DayIntake =>
  day
    ? { date, status: day.status, kcal: round(day.kcal, DIGITS.kcal), protein: round(day.protein, DIGITS.grams), carbs: round(day.carbs, DIGITS.grams), fat: round(day.fat, DIGITS.grams) }
    : { date, status: 'unlogged', kcal: null, protein: null, carbs: null, fat: null };

export const roundOrNull = (value: number | null | undefined, digits: number): number | null => (value === null || value === undefined ? null : round(value, digits));

// un récord tal como sale al bundle (sin lo interno)
export const recordValue = ({ hevy_derived: _hevy, workoutId: _workout, ...pr }: PrEvent) => ({
  ...pr,
  e1rmKg: round(pr.e1rmKg, DIGITS.e1rm),
  previousKg: roundOrNull(pr.previousKg, DIGITS.e1rm),
  jumpPct: roundOrNull(pr.jumpPct, DIGITS.pct),
});
