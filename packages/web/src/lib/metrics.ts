// pantallas de métricas (entreno y revisión semanal): su cliente de /api/metrics (aparte de api.ts), etiquetas de
// músculos, zonas, récords, progresión, tdee, anclas y motivos de unos objetivos, el objetivo (en el servidor; el que
// quedó en este navegador antes de j5 se sube una vez) y la semana de la url
import { createHttp } from '@platform/ui/http';
import {
  addDays,
  DEFAULT_GOAL,
  GOAL_KINDS,
  GOAL_RATES,
  isLocalDate,
  METRICS_QUERY,
  TARGETS_ERROR,
  weekStartOf,
  type AnchorDimension,
  type BodyProfile,
  type ExerciseHistory,
  type ExerciseListResponse,
  type Goal,
  type GoalKind,
  type GoalResponse,
  type MuscleGroup,
  type PrStatus,
  type Progression,
  type ProgressionHold,
  type TargetIssue,
  type TargetsDraft,
  type TdeePauseReason,
  type TdeeStatus,
  type VolumeZone,
  type WeekBundle,
  type WorkoutBundle,
} from '@jevi/contracts';
import { m } from '$lib/paraglide/messages';
import { API_BASE, apiErrorBody } from '$lib/api';
import { getLocale } from '$lib/i18n';
import { decimal, today } from '$lib/nutrition';

const { get, put, del } = createHttp({ base: API_BASE });
const query = (params: Record<string, string>) => new URLSearchParams(params).toString();

// la semana va en la query (el access log de la api registra el path); sin objetivo en la query, el guardado
export const metricsApi = {
  week: (start: string) => get<WeekBundle>(`/api/metrics/week?${query({ [METRICS_QUERY.start]: start })}`),
  workout: (id: string) => get<WorkoutBundle>(`/api/metrics/workout?${query({ [METRICS_QUERY.id]: id })}`),
  exercises: () => get<ExerciseListResponse>('/api/metrics/exercises'),
  exercise: (id: string) => get<ExerciseHistory>(`/api/metrics/exercise?${query({ [METRICS_QUERY.id]: id })}`),
  profile: () => get<BodyProfile>('/api/metrics/profile'),
  setProfile: (profile: BodyProfile) => put<void>('/api/metrics/profile', profile),
  goal: () => get<GoalResponse>('/api/metrics/goal'),
  setGoal: (goal: Goal) => put<void>('/api/metrics/goal', goal),
  setTargets: (draft: TargetsDraft) => put<GoalResponse>('/api/metrics/targets', draft),
  resetTargets: () => del<void>('/api/metrics/targets'),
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

// el objetivo que guardó este navegador antes de j5, con su ritmo acotado; null si no hay o no vale
function browserGoal(): Goal | null {
  try {
    const stored = JSON.parse(localStorage.getItem(GOAL_KEY) ?? 'null') as Partial<Goal> | null;
    const kind = GOAL_KINDS.find((k) => k === stored?.kind);
    if (!kind || typeof stored?.ratePctPerWeek !== 'number') return null;
    return { kind, ratePctPerWeek: Math.min(Math.max(stored.ratePctPerWeek, 0), GOAL_RATES[kind].max) };
  } catch {
    return null;
  }
}

/** el objetivo del servidor; si nunca se eligió y este navegador tenía uno, se sube una vez (una sesión de solo
 *  lectura no puede: queda para la siguiente) */
export async function loadGoal(): Promise<GoalResponse> {
  const view = await metricsApi.goal();
  const local = view.goal ? null : browserGoal();
  if (!local) {
    localStorage.removeItem(GOAL_KEY);
    return view;
  }
  try {
    await metricsApi.setGoal(local);
    localStorage.removeItem(GOAL_KEY);
    return { ...view, goal: local };
  } catch (err) {
    console.warn('[metrics] el objetivo de este navegador no se pudo subir:', err);
    return view;
  }
}

export const goalOf = (view: GoalResponse | null): Goal => view?.goal ?? DEFAULT_GOAL;

// los motivos de un 422 { error: 'targets', issues } (de /api/metrics/targets o de confirmar una propuesta)
export const targetIssues = (err: unknown): TargetIssue[] => {
  const body = apiErrorBody(err);
  return body?.error === TARGETS_ERROR && Array.isArray(body.issues) ? (body.issues as TargetIssue[]) : [];
};

export const TARGET_ISSUE_LABELS: Record<TargetIssue, () => string> = {
  no_reference: m.target_issue_no_reference,
  kcal_floor: m.target_issue_kcal_floor,
  kcal_step: m.target_issue_kcal_step,
  kcal_rate: m.target_issue_kcal_rate,
  protein_range: m.target_issue_protein_range,
  fat_min: m.target_issue_fat_min,
  carbs_negative: m.target_issue_carbs_negative,
};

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

// en una fila, junto a su barra
export const ZONE_SHORT_LABELS: Record<VolumeZone, () => string> = {
  under: m.zone_short_under,
  maintenance: m.zone_short_maintenance,
  productive: m.zone_short_productive,
  high: m.zone_short_high,
  over: m.zone_short_over,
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
