// objetivos por ritmo de peso: kcal = tdee ± ritmo (corte ≤ 1 % del peso/semana, volumen ≤ 0,5 %), a lo sumo ±150
// kcal frente a la semana anterior y nunca bajo el suelo = max(bmr × 1,1, constante por sexo); proteína 1,6–2,2 g/kg,
// grasa ≥ 0,6 g/kg y ≥ 20 % de las kcal, hidratos el resto. cada semana cerrada fija los de la siguiente
import {
  addDays,
  ATWATER_EU,
  GOAL_RATES,
  type BmrSex,
  type BodyProfile,
  type Goal,
  type GoalKind,
  type MacroTargets,
  type TargetIssue,
  type TargetsDraft,
} from '@jevi/contracts';
import { clamp, round } from '../stats.js';
import { bmr, KCAL_PER_KG, type TdeeRun } from './tdee.js';
import { trendAt, type TrendPoint } from './weight.js';

export const SEX_FLOOR_KCAL: Readonly<Record<BmrSex, number>> = { female: 1_200, male: 1_500 };
export const BMR_FLOOR_FACTOR = 1.1;
export const STEP_CAP_KCAL = 150;
export const PROTEIN_G_PER_KG = { min: 1.6, max: 2.2 } as const;
// dentro del rango: más proteína en déficit
export const PROTEIN_BY_GOAL: Readonly<Record<GoalKind, number>> = { cut: 2.2, maintain: 1.9, bulk: 1.6 };
export const FAT_MIN_G_PER_KG = 0.6;
export const FAT_MIN_KCAL_SHARE = 0.2;
const GOAL_SIGN: Readonly<Record<GoalKind, number>> = { cut: -1, maintain: 0, bulk: 1 };
const DAYS_PER_WEEK = 7;
const WEEK_LAST_DAY = DAYS_PER_WEEK - 1;
const PCT = 100;

// ritmo en % del peso por semana dentro de su tope (0 en mantenimiento)
export const goalRate = (goal: Goal): number => clamp(goal.ratePctPerWeek, 0, GOAL_RATES[goal.kind].max);

// sin sexo no se sabe qué constante: la más alta (la más prudente)
export const floorKcal = (profile: BodyProfile, kg: number, year: number): number =>
  Math.max((bmr(profile, kg, year) ?? 0) * BMR_FLOOR_FACTOR, profile.sex ? SEX_FLOOR_KCAL[profile.sex] : Math.max(...Object.values(SEX_FLOOR_KCAL)));

export interface TargetInput {
  tdeeKcal: number;
  weightKg: number;
  goal: Goal;
  profile: BodyProfile;
  year: number;
  // las kcal de la semana anterior (null sin ellas: sin tope de paso)
  previousKcal: number | null;
}

export function macroTargets({ tdeeKcal, weightKg, goal, profile, year, previousKcal }: TargetInput): MacroTargets {
  const rate = goalRate(goal);
  const raw = tdeeKcal + (GOAL_SIGN[goal.kind] * rate * weightKg * KCAL_PER_KG) / (PCT * DAYS_PER_WEEK);
  const capped = previousKcal === null ? raw : clamp(raw, previousKcal - STEP_CAP_KCAL, previousKcal + STEP_CAP_KCAL);
  const floor = floorKcal(profile, weightKg, year);
  const kcal = Math.round(Math.max(capped, floor));
  const proteinG = weightKg * PROTEIN_BY_GOAL[goal.kind];
  const fatG = Math.max(weightKg * FAT_MIN_G_PER_KG, (kcal * FAT_MIN_KCAL_SHARE) / ATWATER_EU.fat);
  return {
    goal: goal.kind,
    ratePctPerWeek: rate,
    tdeeKcal,
    weightKg,
    kcal,
    floorKcal: floor,
    floored: floor > capped,
    stepCapped: capped !== raw,
    proteinG,
    proteinMinG: weightKg * PROTEIN_G_PER_KG.min,
    proteinMaxG: weightKg * PROTEIN_G_PER_KG.max,
    fatG,
    carbsG: Math.max(0, (kcal - ATWATER_EU.protein * proteinG - ATWATER_EU.fat * fatG) / ATWATER_EU.carbs),
  };
}

export interface TargetPoint {
  // la semana cerrada que los fija (null: los iniciales, del prior)
  weekStart: string | null;
  targets: MacroTargets;
  hevy_derived: boolean;
}

const yearOf = (date: string): number => Number(date.slice(0, 4));

// la cadena de objetivos: los del prior y, tras cada semana cerrada con tdee, los de la siguiente (con su tope)
export function targetChain(run: TdeeRun, trend: readonly TrendPoint[], goal: Goal, profile: BodyProfile): TargetPoint[] {
  const chain: TargetPoint[] = [];
  const first = trend[0];
  if (run.prior !== null && first) {
    chain.push({
      weekStart: null,
      targets: macroTargets({ tdeeKcal: run.prior, weightKg: first.trendKg, goal, profile, year: yearOf(first.date), previousKcal: null }),
      hevy_derived: run.priorHevy || first.hevy_derived,
    });
  }
  run.weeks.forEach((state) => {
    const weekEnd = addDays(state.weekStart, WEEK_LAST_DAY);
    const weight = trendAt(trend, weekEnd);
    if (state.kcal === null || !weight) return;
    const previous = chain.at(-1);
    chain.push({
      weekStart: state.weekStart,
      targets: macroTargets({ tdeeKcal: state.kcal, weightKg: weight.trendKg, goal, profile, year: yearOf(weekEnd), previousKcal: previous?.targets.kcal ?? null }),
      hevy_derived: state.hevy_derived || weight.hevy_derived || (previous?.hevy_derived ?? false),
    });
  });
  return chain;
}

// los objetivos en vigor durante la semana de `weekStart` (los fijó la última semana cerrada antes) y los que fija
// ella para la siguiente
export const targetsDuring = (chain: readonly TargetPoint[], weekStart: string): TargetPoint | null =>
  chain.filter((point) => point.weekStart === null || point.weekStart < weekStart).at(-1) ?? null;
export const targetsAfter = (chain: readonly TargetPoint[], weekStart: string): TargetPoint | null =>
  chain.filter((point) => point.weekStart !== null && point.weekStart === weekStart).at(-1) ?? null;

// lo que acota unos objetivos propuestos: el peso y el suelo de los objetivos calculados, el tdee (sin él, sin tope de
// ritmo), las kcal vigentes (sin ellas, sin tope de paso: una edición a mano) y el objetivo (el ritmo solo hacia su lado)
export interface TargetsReference {
  weightKg: number;
  floorKcal: number;
  tdeeKcal: number | null;
  previousKcal: number | null;
  goal: GoalKind;
}

// lo que se admite frente al tdee sin ser un ritmo (el ruido de su estimación): a los dos lados en mantenimiento y al
// contrario del objetivo en corte y volumen
export const MAINTAIN_TOLERANCE_KCAL = 100;
const GRAMS_DIGITS = 1;
// el ritmo más rápido que se admite, en kcal/día frente al tdee
const rateKcal = (kind: GoalKind, weightKg: number): number => (GOAL_RATES[kind].max * weightKg * KCAL_PER_KG) / (PCT * DAYS_PER_WEEK);

/** la banda de kcal que el objetivo admite: el tope del corte solo por abajo y el del volumen solo por arriba; el suelo
 *  siempre cabe (un tdee bajo el suelo no deja sin objetivos válidos) */
function rateBand(goal: GoalKind, tdeeKcal: number, weightKg: number, floor: number): { minKcal: number; maxKcal: number } {
  const below = goal === 'cut' ? rateKcal('cut', weightKg) : MAINTAIN_TOLERANCE_KCAL;
  const above = goal === 'bulk' ? rateKcal('bulk', weightKg) : MAINTAIN_TOLERANCE_KCAL;
  return { minKcal: tdeeKcal - below, maxKcal: Math.max(tdeeKcal + above, floor) };
}

/** unos objetivos (del agente o a mano) frente a las reglas: suelo, ritmo, tope de paso, proteína, grasa e hidratos */
export function checkTargets(draft: TargetsDraft, ref: TargetsReference): { issues: TargetIssue[]; carbsG: number } {
  const carbsG = (draft.kcal - ATWATER_EU.protein * draft.proteinG - ATWATER_EU.fat * draft.fatG) / ATWATER_EU.carbs;
  const fatMinG = Math.max(ref.weightKg * FAT_MIN_G_PER_KG, (draft.kcal * FAT_MIN_KCAL_SHARE) / ATWATER_EU.fat);
  const band = ref.tdeeKcal === null ? null : rateBand(ref.goal, ref.tdeeKcal, ref.weightKg, ref.floorKcal);
  const checks: [TargetIssue, boolean][] = [
    ['kcal_floor', draft.kcal < ref.floorKcal],
    ['kcal_step', ref.previousKcal !== null && Math.abs(draft.kcal - ref.previousKcal) > STEP_CAP_KCAL],
    ['kcal_rate', band !== null && (draft.kcal < band.minKcal || draft.kcal > band.maxKcal)],
    ['protein_range', draft.proteinG < ref.weightKg * PROTEIN_G_PER_KG.min || draft.proteinG > ref.weightKg * PROTEIN_G_PER_KG.max],
    ['fat_min', draft.fatG < fatMinG],
    ['carbs_negative', carbsG < 0],
  ];
  return { issues: checks.filter(([, failed]) => failed).map(([issue]) => issue), carbsG: round(Math.max(0, carbsG), GRAMS_DIGITS) };
}
