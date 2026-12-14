// pantallas de métricas (entreno y revisión semanal): su cliente de /api/metrics (aparte de api.ts), etiquetas de
// músculos, zonas, récords, progresión, tdee y anclas, el objetivo guardado en el navegador (hasta que viva en el
// servidor) y la semana de la url
import { createHttp } from '@platform/ui/http';
import {
  addDays,
  DEFAULT_GOAL,
  GOAL_KINDS,
  GOAL_RATES,
  isLocalDate,
  METRICS_QUERY,
  weekStartOf,
  type AnchorDimension,
  type BodyProfile,
  type Goal,
  type GoalKind,
  type MuscleGroup,
  type PrStatus,
  type Progression,
  type ProgressionHold,
  type TdeePauseReason,
  type TdeeStatus,
  type VolumeZone,
  type WeekBundle,
} from '@jevi/contracts';
import { m } from '$lib/paraglide/messages';
import { API_BASE } from '$lib/api';
import { getLocale } from '$lib/i18n';
import { decimal, today } from '$lib/nutrition';

const { get, put } = createHttp({ base: API_BASE });
const query = (params: Record<string, string>) => new URLSearchParams(params).toString();

// la semana y el objetivo van en la query: el access log de la api registra el path
export const metricsApi = {
  week: (start: string, goal: Goal) =>
    get<WeekBundle>(`/api/metrics/week?${query({ [METRICS_QUERY.start]: start, [METRICS_QUERY.goal]: goal.kind, [METRICS_QUERY.rate]: String(goal.ratePctPerWeek) })}`),
  profile: () => get<BodyProfile>('/api/metrics/profile'),
  setProfile: (profile: BodyProfile) => put<void>('/api/metrics/profile', profile),
};

// semana de la url (?week=yyyy-mm-dd, cualquier día suyo) y la dependencia que la recarga al cambiar el objetivo
export const WEEK_PARAM = 'week';
export const METRICS_DEPENDENCY = 'jevi:metrics';
const DAYS_PER_WEEK = 7;
const GOAL_KEY = 'jevi:goal';

export const currentWeek = (): string => weekStartOf(today());
export const weekOf = (url: URL): string => {
  const raw = url.searchParams.get(WEEK_PARAM);
  const week = raw && isLocalDate(raw) ? weekStartOf(raw) : currentWeek();
  return week > currentWeek() ? currentWeek() : week;
};
export const shiftWeek = (week: string, weeks: number): string => addDays(week, weeks * DAYS_PER_WEEK);

// el objetivo del navegador, con su ritmo acotado; mantener si no hay o no vale
export function loadGoal(): Goal {
  try {
    const stored = JSON.parse(localStorage.getItem(GOAL_KEY) ?? 'null') as Partial<Goal> | null;
    const kind = GOAL_KINDS.find((k) => k === stored?.kind);
    if (!kind || typeof stored?.ratePctPerWeek !== 'number') return DEFAULT_GOAL;
    return { kind, ratePctPerWeek: Math.min(Math.max(stored.ratePctPerWeek, 0), GOAL_RATES[kind].max) };
  } catch {
    return DEFAULT_GOAL;
  }
}

export const saveGoal = (goal: Goal): void => localStorage.setItem(GOAL_KEY, JSON.stringify(goal));

const SIGNED_DIGITS = 1;
const PCT = 100;
// con signo (+0,8 / −0,5), para tendencias y saltos
export const signed = (value: number): string => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: SIGNED_DIGITS, signDisplay: 'exceptZero' }).format(value);
export const percent = (ratio: number): string => decimal(ratio * PCT);

export const GOAL_LABELS: Record<GoalKind, () => string> = { cut: m.goal_cut, maintain: m.goal_maintain, bulk: m.goal_bulk };

export const MUSCLE_LABELS: Record<MuscleGroup, () => string> = {
  chest: m.muscle_chest,
  lats: m.muscle_lats,
  upper_back: m.muscle_upper_back,
  traps: m.muscle_traps,
  lower_back: m.muscle_lower_back,
  shoulders: m.muscle_shoulders,
  biceps: m.muscle_biceps,
  triceps: m.muscle_triceps,
  forearms: m.muscle_forearms,
  abdominals: m.muscle_abdominals,
  quadriceps: m.muscle_quadriceps,
  hamstrings: m.muscle_hamstrings,
  glutes: m.muscle_glutes,
  calves: m.muscle_calves,
  abductors: m.muscle_abductors,
  adductors: m.muscle_adductors,
  neck: m.muscle_neck,
};

export const ZONE_LABELS: Record<VolumeZone, () => string> = {
  under: m.zone_under,
  maintenance: m.zone_maintenance,
  productive: m.zone_productive,
  high: m.zone_high,
  over: m.zone_over,
};

export const PR_LABELS: Record<PrStatus, () => string> = { confirmed: m.pr_confirmed, held: m.pr_held, rejected: m.pr_rejected };

export const TDEE_LABELS: Record<TdeeStatus, () => string> = { warming: m.tdee_warming, ok: m.tdee_ok, paused: m.tdee_paused };

export const PAUSE_LABELS: Record<TdeePauseReason, () => string> = {
  unlogged: m.tdee_reason_unlogged,
  no_complete_days: m.tdee_reason_no_complete_days,
  weights: m.tdee_reason_weights,
};

export const ANCHOR_LABELS: Record<AnchorDimension, () => string> = {
  logging: m.anchor_logging,
  energy: m.anchor_energy,
  protein: m.anchor_protein,
  weight_rate: m.anchor_weight_rate,
  training_volume: m.anchor_training_volume,
  progression: m.anchor_progression,
  performance: m.anchor_performance,
  effort: m.anchor_effort,
};

const HOLD_LABELS: Record<ProgressionHold, (p: Progression) => string> = {
  below_top: (p) => m.hold_below_top({ max: p.repMax }),
  rpe_high: () => m.hold_rpe_high(),
  rpe_missing: () => m.hold_rpe_missing(),
  one_exposure: () => m.hold_one_exposure(),
  load_changed: () => m.hold_load_changed(),
  no_working_sets: () => m.hold_no_working_sets(),
};

// la propuesta (o por qué se espera) de una progresión
export function progressionText(p: Progression): string {
  if (p.reason) return HOLD_LABELS[p.reason](p);
  if (p.action === 'add_rep') return m.progression_add_rep({ reps: p.reps ?? p.repMax });
  if (p.action === 'reduce_assistance') return m.progression_reduce_assistance({ kg: decimal(p.toKg ?? 0) });
  return m.progression_add_load({ kg: decimal(p.toKg ?? 0) });
}
