// historial sintético con semilla (golden tests y escaparate): entrenos push/pull/legs con doble progresión simulada
// sobre un 1rm real que crece, pesos diarios con ruido que siguen el balance energético e ingestas con días
// completos, parciales y sin registrar. recorre cada rama del motor: clases de serie (calentamiento, probable,
// dropset, fallo sin rpe), cargas de peso corporal (lastre, asistido, solo repeticiones, duración), e1rm rts y
// epley (sin rpe, rpe 6, más de 12 repeticiones), récords normales, retenido confirmado y rechazado (errata),
// zonas de volumen de under a over, cada motivo de espera de la doble progresión, una semana de descarga y, con
// `gaps`, cada motivo de pausa del tdee. la misma semilla da el mismo historial. los ids no se parecen a los de hevy
import { addDays, type BodyProfile, type ExerciseType, type SetType } from '@jevi/contracts';
import { createRng, type Rng } from './random.js';
import { round } from './stats.js';
import type { DayInput, ExerciseInput, History, RepRangeInput, SetInput, TemplateInput, WeightInput, WorkoutInput } from './types.js';

export interface SyntheticOptions {
  seed: number;
  // lunes del primer día
  start: string;
  weeks?: number;
  // los entrenos, plantillas y rangos salen de hevy (el escaparate no: no son datos de hevy)
  hevyWorkouts?: boolean;
  // qué pesos llegan de hevy: ninguno, los de los domingos o todos
  hevyWeights?: 'none' | 'sundays' | 'all';
  // semanas con huecos que pausan el tdee (sin registrar, solo parciales, sin pesos)
  gaps?: boolean;
  profile?: BodyProfile;
}

export const SYNTHETIC_DEFAULTS = { weeks: 12, hevyWorkouts: true, hevyWeights: 'sundays', gaps: true } as const;
export const SYNTHETIC_PREFIX = 'syn-';
const DEFAULT_PROFILE: BodyProfile = { sex: 'male', birthYear: 1994, heightCm: 180 };

// semanas del guion. con gaps: 3 de vacaciones (4 días sin registrar y solo un entreno, de calentamientos), 5 solo
// con parciales y 6 sin pesos (y la 5 casi). siempre: 4 trae una errata en la sentadilla, 5 es de descarga, 6 un
// salto real del press (más carga, confirmado) y 8 y 9 especialización de tríceps (zona alta y por encima del mrv)
const WEEK = { vacation: 3, deload: 5, partialOnly: 5, noWeights: 6, typo: 4, jump: 6 } as const;
const DAYS_PER_WEEK = 7;
const SUNDAY = 6;
const SESSION_DAYS = [0, 2, 4] as const;
const SESSION_HOUR_MS = 18 * 3_600_000;
const MS_PER_MINUTE = 60_000;
const DELOAD_SETS = 0.34;
const TYPO_FACTOR = 1.5;
const JUMP_FACTOR = 1.2;
const EPLEY = 30;
const RPE = { min: 6, max: 10, step: 0.5 } as const;
const WARMUP_STEPS = [0.4, 0.6] as const;
const PROBABLE_WARMUP = 0.5;
const DROPSET = 0.7;
const STEP_KG = 2.5;

interface Lift {
  slug: string;
  title: string;
  type: ExerciseType;
  primary: string;
  secondary: string[];
  range: [number, number];
  sets: number;
  // 1rm real en la carga que mueve (kg) y su crecimiento por semana
  oneRm: number;
  growth: number;
  // peso anotado inicial (lastre, asistencia o carga)
  weight: number;
  // cuándo se anota el rpe: siempre, nunca, a veces, o un 6 fijo (fuera de la tabla rts)
  rpe: 'always' | 'never' | 'sometimes' | 'six';
  warmups?: 'typed' | 'probable';
  finisher?: 'dropset' | 'failure';
  durationS?: number;
  // sube la carga tras una sola exposición arriba del rango y sin bajar repeticiones (la regla pide 2: load_changed)
  impatient?: boolean;
  // empieza ya en lo alto del rango (su primera exposición cumple: one_exposure)
  startAtTop?: boolean;
}

const SESSIONS: readonly { title: string; lifts: Lift[] }[] = [
  {
    title: 'Push',
    lifts: [
      { slug: 'bench', title: 'Bench Press', type: 'weight_reps', primary: 'chest', secondary: ['triceps', 'shoulders'], range: [6, 10], sets: 4, oneRm: 100, growth: 0.9, weight: 77.5, rpe: 'always', warmups: 'typed' },
      { slug: 'ohp', title: 'Overhead Press', type: 'weight_reps', primary: 'shoulders', secondary: ['triceps'], range: [6, 10], sets: 3, oneRm: 60, growth: 0.4, weight: 45, rpe: 'always' },
      { slug: 'dips', title: 'Weighted Dips', type: 'bodyweight_reps', primary: 'triceps', secondary: ['chest'], range: [8, 12], sets: 3, oneRm: 135, growth: 0.5, weight: 5, rpe: 'always', impatient: true },
      { slug: 'pushup', title: 'Push Up', type: 'reps_only', primary: 'chest', secondary: ['triceps'], range: [12, 15], sets: 2, oneRm: 135, growth: 0.6, weight: 0, rpe: 'always', startAtTop: true },
      { slug: 'pushdown', title: 'Triceps Pushdown', type: 'weight_reps', primary: 'triceps', secondary: [], range: [10, 15], sets: 3, oneRm: 50, growth: 0.3, weight: 30, rpe: 'six', finisher: 'dropset' },
    ],
  },
  {
    title: 'Pull',
    lifts: [
      { slug: 'pullup', title: 'Weighted Pull Up', type: 'bodyweight_reps', primary: 'lats', secondary: ['biceps'], range: [5, 8], sets: 3, oneRm: 105, growth: 0.5, weight: 7.5, rpe: 'always' },
      { slug: 'row', title: 'Barbell Row', type: 'weight_reps', primary: 'upper_back', secondary: ['lats', 'biceps'], range: [6, 10], sets: 4, oneRm: 95, growth: 0.7, weight: 70, rpe: 'always', warmups: 'probable' },
      { slug: 'assisted', title: 'Assisted Chin Up', type: 'bodyweight_assisted_reps', primary: 'lats', secondary: ['biceps'], range: [8, 12], sets: 2, oneRm: 90, growth: 0.6, weight: 20, rpe: 'always' },
      { slug: 'curl', title: 'Dumbbell Curl', type: 'weight_reps', primary: 'biceps', secondary: ['forearms'], range: [8, 12], sets: 3, oneRm: 22, growth: 0.15, weight: 14, rpe: 'never', finisher: 'failure' },
    ],
  },
  {
    title: 'Legs',
    lifts: [
      { slug: 'squat', title: 'Squat', type: 'weight_reps', primary: 'quadriceps', secondary: ['glutes', 'adductors'], range: [5, 8], sets: 4, oneRm: 130, growth: 1.1, weight: 100, rpe: 'always', warmups: 'typed' },
      { slug: 'rdl', title: 'Romanian Deadlift', type: 'weight_reps', primary: 'hamstrings', secondary: ['glutes', 'lower_back'], range: [6, 10], sets: 3, oneRm: 120, growth: 0.8, weight: 90, rpe: 'sometimes' },
      { slug: 'calf', title: 'Standing Calf Raise', type: 'weight_reps', primary: 'calves', secondary: [], range: [12, 15], sets: 3, oneRm: 140, growth: 0.5, weight: 90, rpe: 'always' },
      { slug: 'plank', title: 'Plank', type: 'duration', primary: 'abdominals', secondary: [], range: [1, 1], sets: 2, oneRm: 0, growth: 0, weight: 0, rpe: 'never', durationS: 60 },
    ],
  },
];
// series de tríceps que añaden las semanas de especialización
const SPECIALIZATION_SETS: Readonly<Record<number, number>> = { 8: 4, 9: 8 };
const SPECIALIZED = 'pushdown';

// energía y cuerpo: tdee real muy por encima del prior de mifflin (muy activo frente a 1,55: la primera observación
// corrige el prior y el objetivo choca con el tope de paso), déficit con ruido y ruido de báscula
export const SYNTHETIC_TDEE = 3_300;
const BODY = { startKg: 82, tdee: SYNTHETIC_TDEE, intake: 2_850, intakeSd: 250, scaleSd: 0.35, weighChance: 0.85, completeChance: 0.82, partialChance: 0.1, partialShare: 0.6 } as const;
const KCAL_PER_KG = 7_700;
const MACROS = { proteinPerKg: 2, fatPerKg: 0.9, kcalProtein: 4, kcalCarbs: 4, kcalFat: 9 } as const;

const idOf = (...parts: (string | number)[]) => `${SYNTHETIC_PREFIX}${parts.join('-')}`;
const rpeStep = (value: number) => Math.min(RPE.max, Math.max(RPE.min, Math.round(value / RPE.step) * RPE.step));

// carga que mueve un peso anotado
const loadOf = (lift: Lift, weight: number, bodyweight: number) =>
  lift.type === 'bodyweight_reps' || lift.type === 'reps_only' ? bodyweight + weight : lift.type === 'bodyweight_assisted_reps' ? bodyweight - weight : weight;

interface LiftState {
  weight: number;
  target: number;
  // exposiciones seguidas en lo alto del rango a rpe ≤ 8
  topStreak: number;
}

// una exposición: calentamientos, series efectivas con fatiga y el remate; avanza la doble progresión
function perform(rng: Rng, lift: Lift, state: LiftState, oneRm: number, bodyweight: number, setCount: number): { sets: SetInput[]; next: LiftState } {
  const set = (type: SetType, weightKg: number | null, reps: number | null, rpe: number | null, durationS: number | null = null): SetInput => ({ type, weightKg, reps, rpe, durationS, distanceM: null });
  if (lift.type === 'duration') return { sets: Array.from({ length: setCount }, () => set('normal', null, null, null, lift.durationS! + rng.int(-10, 10))), next: state };

  const logged = (rpe: number) => (lift.rpe === 'never' ? null : lift.rpe === 'six' ? RPE.min : lift.rpe === 'sometimes' && rng.chance(0.4) ? null : rpeStep(rpe));
  const load = loadOf(lift, state.weight, bodyweight);
  const warmups =
    lift.warmups === 'typed'
      ? WARMUP_STEPS.map((step) => set('warmup', round(state.weight * step, 1), 5, null))
      : lift.warmups === 'probable'
        ? [set('normal', round(state.weight * PROBABLE_WARMUP, 1), 8, null)]
        : [];
  const working = Array.from({ length: setCount }, (_, i) => {
    const capacity = EPLEY * (oneRm / load - 1) - i * 0.5 + rng.normal(0, 0.4);
    const reps = Math.max(1, Math.min(state.target, Math.floor(capacity)));
    return set('normal', lift.type === 'reps_only' ? null : state.weight, reps, logged(10 - Math.max(0, capacity - reps)));
  });
  const finisher =
    lift.finisher === 'dropset'
      ? [set('dropset', round(state.weight * DROPSET, 1), state.target, null)]
      : lift.finisher === 'failure'
        ? [set('failure', state.weight, Math.max(1, Math.floor(EPLEY * (oneRm / load - 1) - setCount * 0.5)), null)]
        : [];

  const atTop = working.every((s) => (s.reps ?? 0) >= lift.range[1] && s.rpe !== null && s.rpe <= 8);
  const allHit = working.every((s) => (s.reps ?? 0) >= state.target);
  const topStreak = atTop ? state.topStreak + 1 : 0;
  const progress = topStreak >= (lift.impatient ? 1 : 2) && lift.type !== 'reps_only';
  const next: LiftState = progress
    ? { weight: lift.type === 'bodyweight_assisted_reps' ? Math.max(0, state.weight - STEP_KG) : state.weight + STEP_KG, target: lift.impatient ? state.target : lift.range[0], topStreak: 0 }
    : { weight: state.weight, target: allHit ? Math.min(lift.range[1], state.target + 1) : state.target, topStreak };
  return { sets: [...warmups, ...working, ...finisher], next };
}

export function syntheticHistory(options: SyntheticOptions): History {
  const { seed, start, weeks = SYNTHETIC_DEFAULTS.weeks, hevyWorkouts = SYNTHETIC_DEFAULTS.hevyWorkouts, hevyWeights = SYNTHETIC_DEFAULTS.hevyWeights, gaps = SYNTHETIC_DEFAULTS.gaps } = options;
  const rng = createRng(seed);
  const lifts = SESSIONS.flatMap((session) => session.lifts);
  const templates: TemplateInput[] = lifts.map((lift) => ({ id: idOf(lift.slug), title: lift.title, type: lift.type, primary: lift.primary, secondary: lift.secondary, hevy_derived: hevyWorkouts }));
  const repRanges: RepRangeInput[] = lifts
    .filter((lift) => lift.type !== 'duration')
    .map((lift) => ({ templateId: idOf(lift.slug), min: lift.range[0], max: lift.range[1], hevy_derived: hevyWorkouts }));

  const states = new Map(lifts.map((lift) => [lift.slug, { weight: lift.weight, target: lift.range[lift.startAtTop ? 1 : 0], topStreak: 0 } satisfies LiftState]));
  const workouts: WorkoutInput[] = [];
  const weights: WeightInput[] = [];
  const days: DayInput[] = [];
  let trueKg: number = BODY.startKg;

  for (let week = 0; week < weeks; week++) {
    const vacation = gaps && week === WEEK.vacation;
    const deload = week === WEEK.deload;
    for (let dow = 0; dow < DAYS_PER_WEEK; dow++) {
      const date = addDays(start, week * DAYS_PER_WEEK + dow);
      const kcal = Math.max(1_200, rng.normal(BODY.intake, BODY.intakeSd));
      const proteinG = trueKg * MACROS.proteinPerKg * rng.between(0.85, 1.1);
      const fatG = trueKg * MACROS.fatPerKg * rng.between(0.8, 1.2);
      const carbsG = Math.max(0, (kcal - proteinG * MACROS.kcalProtein - fatG * MACROS.kcalFat) / MACROS.kcalCarbs);
      const roll = rng.next();
      const unlogged = (vacation && dow < 4) || roll >= BODY.completeChance + BODY.partialChance;
      const partial = (gaps && week === WEEK.partialOnly) || roll >= BODY.completeChance;
      if (!unlogged) {
        const share = partial ? BODY.partialShare : 1;
        days.push({ date, status: partial ? 'partial' : 'complete', kcal: round(kcal * share), protein: round(proteinG * share, 1), carbs: round(carbsG * share, 1), fat: round(fatG * share, 1) });
      }

      const weigh = rng.chance(BODY.weighChance) && !(gaps && (week === WEEK.noWeights || (week === WEEK.noWeights - 1 && dow > 1)));
      const scaleKg = round(trueKg + rng.normal(0, BODY.scaleSd), 1);
      const fromHevy = hevyWeights === 'all' || (hevyWeights === 'sundays' && dow === SUNDAY);
      if (weigh) weights.push({ date, kg: scaleKg, hevy_derived: fromHevy });
      trueKg += (kcal - BODY.tdee) / KCAL_PER_KG;

      const session = SESSION_DAYS.indexOf(dow as (typeof SESSION_DAYS)[number]);
      if (session < 0 || (vacation && session > 0)) continue;
      const plan = SESSIONS[session]!;
      const exercises: ExerciseInput[] = plan.lifts.map((lift) => {
        const jumped = lift.slug === 'ohp' && week >= WEEK.jump;
        const current = states.get(lift.slug)!;
        // el salto del press: 1rm y carga un 20 % arriba desde su semana
        const state = jumped && week === WEEK.jump && dow === SESSION_DAYS[0] ? { ...current, weight: Math.round((current.weight * JUMP_FACTOR) / STEP_KG) * STEP_KG } : current;
        const oneRm = (lift.oneRm + lift.growth * week) * (jumped ? JUMP_FACTOR : 1);
        const extra = lift.slug === SPECIALIZED ? (SPECIALIZATION_SETS[week] ?? 0) : 0;
        const setCount = deload ? Math.max(1, Math.round(lift.sets * DELOAD_SETS)) : lift.sets + extra;
        const performed = perform(rng, lift, state, oneRm, trueKg, setCount);
        states.set(lift.slug, deload ? state : performed.next);
        // en vacaciones el press de banca se queda en calentamientos
        const sets = vacation && lift.slug === 'bench' ? performed.sets.map((s) => ({ ...s, type: 'warmup' as const })) : performed.sets;
        // errata: una serie de sentadilla anotada con el peso de otra cosa
        const typo = lift.slug === 'squat' && week === WEEK.typo && dow === SESSION_DAYS[2];
        const logged = typo ? sets.map((s, i) => (i === sets.length - 1 ? { ...s, weightKg: round((s.weightKg ?? 0) * TYPO_FACTOR, 1) } : s)) : sets;
        return { templateId: idOf(lift.slug), title: lift.title, sets: logged };
      });
      const durationMin = rng.int(50, 75);
      workouts.push({
        id: idOf('w', week, dow),
        title: plan.title,
        date,
        startMs: Date.parse(`${date}T00:00:00Z`) + SESSION_HOUR_MS + rng.int(0, 60) * MS_PER_MINUTE,
        durationMin,
        exercises,
        hevy_derived: hevyWorkouts,
      });
    }
  }
  return { profile: options.profile ?? DEFAULT_PROFILE, templates, repRanges, workouts, weights, days };
}
