// operador: seed-demo [--weeks <n>] [--locale en|es] [--apply] crea o resetea la cuenta sintética del escaparate
// (DEMO_SUB) con su historial de demostración hasta hoy. sin --apply es una simulación que solo cuenta lo que haría.
// la demo se abre con DEMO_ENABLED=1: docker compose exec jevi node dist/seed-demo.js [--apply]
import { LOCALES, type Locale } from '@jevi/contracts';
import { closeDb } from '../db/connection.js';
import { findDemoUser } from '../services/auth.js';
import { demoPlan, seedDemo } from '../services/demo.js';
import { DEMO_SEED } from '../constants.js';

const FLAG = { apply: '--apply', weeks: '--weeks', locale: '--locale' } as const;
const DEFAULT_LOCALE: Locale = 'en';
const USAGE_EXIT = 2;
const FAILED_EXIT = 1;
const TAG = 'seed-demo:';
const WEEKS_RE = /^[1-9]\d?$/;

const args = process.argv.slice(2);
const valueOf = (flag: string): string | undefined => {
  const i = args.indexOf(flag);
  return i < 0 ? undefined : args[i + 1];
};
const known = new Set([FLAG.apply, FLAG.weeks, FLAG.locale, valueOf(FLAG.weeks), valueOf(FLAG.locale)]);
const weeksArg = valueOf(FLAG.weeks) ?? String(DEMO_SEED.weeks);
const localeArg = valueOf(FLAG.locale) ?? DEFAULT_LOCALE;
const locale = LOCALES.find((value) => value === localeArg);
if (args.some((arg) => !known.has(arg)) || !WEEKS_RE.test(weeksArg) || Number(weeksArg) < DEMO_SEED.minWeeks || !locale) {
  console.error(`uso: seed-demo [${FLAG.weeks} <${DEMO_SEED.minWeeks}–99>] [${FLAG.locale} ${LOCALES.join('|')}] [${FLAG.apply}]`);
  process.exit(USAGE_EXIT);
}

const now = Date.now();
const plan = demoPlan(Number(weeksArg), locale, now);
const { workouts, weights, days } = plan.history;
try {
  const existing = findDemoUser();
  console.log(`${TAG} ${plan.weeks} semanas, del ${plan.start} al ${plan.end} (${DEMO_SEED.timezone}), datos en ${plan.locale}`);
  console.log(`${TAG} ${workouts.length} entrenos, ${weights.length} pesos, ${days.length} días con comida`);
  console.log(`${TAG} ${existing ? `la cuenta ${existing.id} se borra entera y se crea de nuevo` : 'se crea la cuenta'}`);
  if (!process.argv.includes(FLAG.apply)) {
    console.log(`${TAG} simulación: no se ha escrito nada; repítelo con ${FLAG.apply}`);
  } else {
    const seeded = await seedDemo(plan, now);
    console.log(`${TAG} cuenta ${seeded.userId} sembrada: ${seeded.meals} comidas, objetivos propios ${seeded.targetsSet ? 'fijados' : 'sin fijar (quedan los calculados)'}`);
  }
} catch (err) {
  console.error(`${TAG} ${(err as Error).message}`);
  process.exitCode = FAILED_EXIT;
} finally {
  closeDb();
}
