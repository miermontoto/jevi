// el escaparate: la cuenta sintética de DEMO_SUB con el historial de @jevi/metrics (syntheticHistory, sin nada de hevy)
// hasta hoy en su zona: entrenos push/pull/legs con su rutina, pesos diarios y lo comido cada día repartido en
// franjas, el objetivo y unos objetivos propios. sembrar otra vez la borra entera por deleteAccount (con sus runs,
// máquinas y lo que generó la ia) y la crea de nuevo. sus consentimientos llevan DEMO_SEED.consentMark en lugar del
// sha256 de un texto servido: nadie los dio, la cuenta no es de una persona. la ia no se finge: sus salidas las genera
// después un runner de verdad vinculado a la cuenta
import {
  addDays,
  ATWATER_EU,
  CONSENT_KINDS,
  CONSENT_VERSIONS,
  localDate,
  MANUAL_SOURCE,
  MEAL_SLOTS,
  weekStartOf,
  type Locale,
  type MealItemBasis,
  type MealSlot,
  type TargetsDraft,
} from '@jevi/contracts';
import { syntheticHistory, type DayInput, type History } from '@jevi/metrics';
import { getDb } from '../db/connection.js';
import { grantConsent } from '../queries/consents.js';
import { insertDemoTraining } from '../queries/demo.js';
import { createMeal, setDayCompleteness, type NewMealItem } from '../queries/meals.js';
import { createUser, findUserByOidcSub, markShowcaseUser, updateBodyProfile, updateUserPrefs } from '../queries/users.js';
import { saveUserGoal } from '../queries/weekly.js';
import { upsertManualWeight } from '../queries/weights.js';
import { catalogText } from '../messages.js';
import { deleteAccount } from './account.js';
import { findDemoUser } from './auth.js';
import { setUserTargets, weekBundle } from './metrics.js';
import { DEMO_GOAL, DEMO_SEED, DEMO_SUB } from '../constants.js';

const DAYS_PER_WEEK = 7;
const MS_PER_MINUTE = 60_000;
const DEMO_NAME_KEY = 'demo_user_name';
const MENU_KEY_PREFIX = 'demo_meal_';
const MENU_SIZE = 3;
// sets de cada ejercicio en la rutina (solo cuentan sus rangos de repeticiones)
const ROUTINE_SETS = 3;
const ROUTINE_TITLE_SEPARATOR = ' / ';
const PARTIAL_SLOTS: readonly MealSlot[] = ['breakfast', 'lunch'];
// una línea con sus kcal y macros tecleados, sin alimento detrás
const MANUAL_BASIS: MealItemBasis = 'manual';
// qué parte de cada macro del día va a cada franja (cada columna suma 1 entre las cuatro)
const SLOT_SHARES: Readonly<Record<MealSlot, Readonly<Record<Macro, number>>>> = {
  breakfast: { protein: 0.2, carbs: 0.3, fat: 0.2 },
  lunch: { protein: 0.35, carbs: 0.3, fat: 0.3 },
  dinner: { protein: 0.3, carbs: 0.3, fat: 0.35 },
  snack: { protein: 0.15, carbs: 0.1, fat: 0.15 },
};
const MACROS = ['protein', 'carbs', 'fat'] as const;
type Macro = (typeof MACROS)[number];
const DIGITS = { kcal: 0, grams: 1 } as const;
// los objetivos propios: los calculados redondeados como los pondría alguien a mano (la proteína hacia abajo y la grasa
// hacia arriba: los calculados pueden estar en el tope de su rango o en el suelo)
const TARGETS_STEP = { kcal: 50, grams: 5 } as const;

export interface DemoPlan {
  locale: Locale;
  start: string;
  end: string;
  weeks: number;
  history: History;
}

export interface DemoSeed {
  userId: number;
  replacedUserId: number | null;
  meals: number;
  targetsSet: boolean;
}

const roundTo = (value: number, digits: number): number => Math.round(value * 10 ** digits) / 10 ** digits;

// reparte `total` según `weights` sin perder nada al redondear: el último se lleva el resto
const apportion = (total: number, weights: readonly number[], digits: number): number[] => {
  const sum = weights.reduce((a, b) => a + b, 0);
  const parts = weights.map((weight) => roundTo((total * weight) / sum, digits));
  return parts.map((part, i) => (i === parts.length - 1 ? roundTo(total - parts.slice(0, -1).reduce((a, b) => a + b, 0), digits) : part));
};

// el día del generador en sus franjas, con los mismos totales: un día parcial solo tiene desayuno y comida
function mealsOf(day: DayInput, index: number, locale: Locale): { slot: MealSlot; item: NewMealItem }[] {
  const slots = day.status === 'complete' ? MEAL_SLOTS : PARTIAL_SLOTS;
  const macros = Object.fromEntries(MACROS.map((macro) => [macro, apportion(day[macro], slots.map((slot) => SLOT_SHARES[slot][macro]), DIGITS.grams)])) as Record<Macro, number[]>;
  const energy = slots.map((_, i) => MACROS.reduce((kcal, macro) => kcal + ATWATER_EU[macro] * macros[macro][i]!, 0));
  const kcal = apportion(day.kcal, energy, DIGITS.kcal);
  return slots.map((slot, i) => ({
    slot,
    item: {
      foodRef: null,
      source: MANUAL_SOURCE,
      name: catalogText(locale, `${MENU_KEY_PREFIX}${slot}_${((index + i) % MENU_SIZE) + 1}`),
      brand: null,
      grams: null,
      basis: MANUAL_BASIS,
      nutrients: { kcal: kcal[i]!, protein: macros.protein[i]!, carbs: macros.carbs[i]!, fat: macros.fat[i]!, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null },
    },
  }));
}

/** lo que sembraría seed-demo ahora: `weeks` semanas enteras del generador acabadas en la de hoy, sin lo que aún no
 *  ha pasado. puro salvo el reloj */
export function demoPlan(weeks: number, locale: Locale, now: number): DemoPlan {
  const end = localDate(now, DEMO_SEED.timezone);
  const start = addDays(weekStartOf(end), -(weeks - 1) * DAYS_PER_WEEK);
  const full = syntheticHistory({ seed: DEMO_SEED.seed, start, weeks, hevyWorkouts: false, hevyWeights: 'none', gaps: false });
  const past = <T extends { date: string }>(rows: readonly T[]): T[] => rows.filter((row) => row.date <= end);
  return { locale, start, end, weeks, history: { ...full, workouts: past(full.workouts), weights: past(full.weights), days: past(full.days) } };
}

const roundedTargets = ({ kcal, proteinG, fatG }: TargetsDraft): TargetsDraft => ({
  kcal: Math.round(kcal / TARGETS_STEP.kcal) * TARGETS_STEP.kcal,
  proteinG: Math.floor(proteinG / TARGETS_STEP.grams) * TARGETS_STEP.grams,
  fatG: Math.ceil(fatG / TARGETS_STEP.grams) * TARGETS_STEP.grams,
});

function storeTraining(userId: number, { templates, repRanges, workouts }: History): void {
  const routineId = `${templates[0]?.id ?? DEMO_SUB}-routine`;
  const exercises = repRanges.map((range) => ({
    exercise_template_id: range.templateId,
    sets: Array.from({ length: ROUTINE_SETS }, () => ({ type: 'normal', rep_range: { start: range.min, end: range.max } })),
  }));
  const routineTitle = [...new Set(workouts.map((workout) => workout.title))].join(ROUTINE_TITLE_SEPARATOR);
  insertDemoTraining(
    userId,
    templates.map(({ id, title, type, primary, secondary }) => ({ id, title, type, primary, secondary })),
    { id: routineId, title: routineTitle, payloadJson: JSON.stringify({ id: routineId, title: routineTitle, exercises }) },
    workouts.map((w) => ({
      id: w.id,
      title: w.title,
      startTime: new Date(w.startMs),
      endTime: new Date(w.startMs + w.durationMin * MS_PER_MINUTE),
      payloadJson: JSON.stringify({
        id: w.id,
        title: w.title,
        exercises: w.exercises.map((e) => ({
          exercise_template_id: e.templateId,
          title: e.title,
          sets: e.sets.map((s) => ({ type: s.type, weight_kg: s.weightKg, reps: s.reps, rpe: s.rpe, distance_meters: s.distanceM, duration_seconds: s.durationS })),
        })),
      }),
    })),
  );
}

/** borra la cuenta del escaparate si existe y la siembra con `plan`. los objetivos propios pasan por setUserTargets
 *  (las reglas de siempre); si no las pasaran, se queda con los calculados. una cuenta con su sub que no sembró
 *  seed-demo no se toca: no se siembra nada */
export async function seedDemo(plan: DemoPlan, now: number): Promise<DemoSeed> {
  const previous = findDemoUser();
  if (!previous && findUserByOidcSub(DEMO_SUB)) throw new Error(`la cuenta con el sub ${DEMO_SUB} no es la del escaparate: ni se borra ni se siembra`);
  if (previous) await deleteAccount(previous.id);
  return getDb().transaction(() => {
    const { id: userId } = createUser({ sub: DEMO_SUB, email: null, name: catalogText(plan.locale, DEMO_NAME_KEY) });
    markShowcaseUser(userId);
    updateUserPrefs(userId, { timezone: DEMO_SEED.timezone });
    updateBodyProfile(userId, plan.history.profile);
    CONSENT_KINDS.forEach((kind) => grantConsent(userId, { kind, version: CONSENT_VERSIONS[kind], textSha256: DEMO_SEED.consentMark }));
    storeTraining(userId, plan.history);
    plan.history.weights.forEach((weight) => upsertManualWeight(userId, weight.date, weight.kg, null));
    const meals = plan.history.days.flatMap((day, index) => {
      const ids = mealsOf(day, index, plan.locale).map(({ slot, item }) => createMeal(userId, { localDate: day.date, slot, eatenAt: null }, [item]));
      setDayCompleteness(userId, day.date, day.status);
      return ids;
    });
    saveUserGoal(userId, DEMO_GOAL);
    const fields = weekBundle(userId, DEMO_SEED.timezone, weekStartOf(plan.end), DEMO_GOAL, plan.end).fields;
    const computed = (fields.nextTargets ?? fields.targets)?.value;
    const targets = computed && setUserTargets(userId, DEMO_SEED.timezone, roundedTargets(computed), { source: 'manual', hevyDerived: false, proposal: null }, now);
    return { userId, replacedUserId: previous?.id ?? null, meals: meals.length, targetsSet: !!targets && 'targets' in targets };
  });
}
