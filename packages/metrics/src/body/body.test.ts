// peso, tdee y objetivos con casos a mano: ewma con huecos, pendiente robusta, cada estado del kalman (warming,
// pausas, sin perfil), prior acotado, convergencia sobre historial sintético y cada regla de los objetivos
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, type BodyProfile, type GoalKind } from '@jevi/contracts';
import { SYNTHETIC_TDEE, syntheticHistory } from '../synthetic.js';
import type { DayInput, WeightInput } from '../types.js';
import { checkTargets, floorKcal, goalRate, MAINTAIN_TOLERANCE_KCAL, macroTargets } from './targets.js';
import { bmr, PRIOR_ACTIVITY, TDEE_LIMITS, tdeeWeeks } from './tdee.js';
import { weightSlope, weightTrend } from './weight.js';

const START = '2026-09-07';
const PROFILE: BodyProfile = { sex: 'male', birthYear: 1994, heightCm: 180 };
const weight = (offset: number, kg: number, hevy = false): WeightInput => ({ date: addDays(START, offset), kg, hevy_derived: hevy });
const day = (offset: number, kcal: number, status: DayInput['status'] = 'complete'): DayInput => ({ date: addDays(START, offset), status, kcal, protein: 150, carbs: 250, fat: 70 });
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

test('ewma con el tiempo: un hueco de 3 días pesa como 3 pasos de α 0,1, y un peso de hevy contagia la tendencia', () => {
  const trend = weightTrend([weight(0, 80), weight(1, 81), weight(4, 79, true), weight(5, 79)]);
  assert.equal(trend[0]!.trendKg, 80);
  assert.equal(trend[1]!.trendKg, 80.1);
  const alpha = 1 - 0.9 ** 3;
  assert.ok(Math.abs(trend[2]!.trendKg - (80.1 + alpha * (79 - 80.1))) < 1e-9);
  assert.deepEqual(
    trend.map((p) => p.hevy_derived),
    [false, false, true, true],
  );
});

test('pendiente de 14 días: theil–sen, robusta a un pesaje raro; pide 4 pesos que cubran una semana', () => {
  const steady = range(14).map((i) => weight(i, 80 - 0.05 * i));
  assert.ok(Math.abs(weightSlope(steady, addDays(START, 13))!.kgPerDay + 0.05) < 1e-9);
  const spiked = steady.map((w, i) => (i === 6 ? { ...w, kg: 84 } : w));
  assert.ok(Math.abs(weightSlope(spiked, addDays(START, 13))!.kgPerDay + 0.05) < 1e-9);
  assert.equal(weightSlope(steady.slice(0, 3), addDays(START, 13)), null);
  assert.equal(weightSlope(steady.slice(8), addDays(START, 13)), null, 'seis días seguidos no cubren una semana');
  assert.equal(weightSlope([weight(0, 80), weight(20, 79), weight(21, 79), weight(22, 78.9), weight(27, 78.8)], addDays(START, 27))!.hevy_derived, false);
  assert.equal(weightSlope([...steady.slice(0, 13), weight(13, 79.4, true)], addDays(START, 13))!.hevy_derived, true);
});

test('prior: mifflin–st jeor × actividad, acotado a 1.200–5.000', () => {
  assert.equal(bmr(PROFILE, 80, 2026), 10 * 80 + 6.25 * 180 - 5 * 32 + 5);
  assert.equal(bmr({ ...PROFILE, sex: 'female' }, 60, 2026), 10 * 60 + 6.25 * 180 - 5 * 32 - 161);
  assert.equal(bmr({ ...PROFILE, heightCm: null }, 80, 2026), null);
  const priorOf = (profile: BodyProfile, kg: number) => tdeeWeeks([day(0, 2000)], [weight(0, kg)], profile, START).prior;
  assert.equal(priorOf(PROFILE, 80), (10 * 80 + 6.25 * 180 - 5 * 32 + 5) * PRIOR_ACTIVITY);
  assert.equal(priorOf({ sex: 'female', birthYear: 1930, heightCm: 100 }, 25), TDEE_LIMITS.min);
  assert.equal(priorOf({ sex: 'male', birthYear: 2006, heightCm: 250 }, 400), TDEE_LIMITS.max);
});

test('warming hasta 14 días, pausa con más de 3 días sin registrar o sin días completos, y sin pendiente', () => {
  const weights = range(56).map((i) => weight(i, 80 - 0.02 * i));
  const days = range(56).flatMap((i) => {
    const week = Math.floor(i / 7);
    const dow = i % 7;
    if (week === 3 && dow < 4) return [];
    if (week === 4) return [day(i, 1200, 'partial')];
    return [day(i, 2400)];
  });
  // sin pesos del día 31 al 48: a las semanas 5 y 6 les faltan para la pendiente
  const gap = weights.filter((w) => w.date < addDays(START, 31) || w.date > addDays(START, 48));
  const run = tdeeWeeks(days, gap, PROFILE, addDays(START, 55));
  assert.deepEqual(
    run.weeks.map((w) => [w.status, w.reason]),
    [
      ['warming', null],
      ['ok', null],
      ['ok', null],
      ['paused', 'unlogged'],
      ['paused', 'no_complete_days'],
      ['paused', 'weights'],
      ['paused', 'weights'],
      ['ok', null],
    ],
  );
  const paused = run.weeks[3]!;
  assert.equal(paused.kcal, run.weeks[2]!.kcal, 'una semana en pausa no mueve la estimación');
  assert.ok(paused.variance! > run.weeks[2]!.variance!, 'pero su incertidumbre crece (q)');
  assert.equal(paused.unloggedDays, 4);
  assert.equal(run.weeks[0]!.kcal, run.prior, 'en warming manda el prior');
});

test('un día sin registrar nunca cuenta como cero, ni un parcial: solo la media de los completos observa', () => {
  const weights = range(28).map((i) => weight(i, 80));
  const full = range(28).map((i) => day(i, 2500));
  // los mismos días completos con huecos sin registrar y parciales bajos: misma observación
  const holes = full.filter((_, i) => i % 7 !== 3).map((d, i) => (i % 6 === 5 ? { ...d, status: 'partial' as const, kcal: 300 } : d));
  const observed = (days: DayInput[]) => tdeeWeeks(days, weights, PROFILE, addDays(START, 27)).weeks.map((w) => w.observedKcal);
  assert.deepEqual(observed(full), [null, 2500, 2500, 2500]);
  assert.deepEqual(observed(holes), [null, 2500, 2500, 2500]);
});

test('sin perfil, la primera observación hace de prior; sin datos no hay estimación', () => {
  const weights = range(21).map((i) => weight(i, 80));
  const run = tdeeWeeks(range(21).map((i) => day(i, 2600)), weights, { sex: null, birthYear: null, heightCm: null }, addDays(START, 20));
  assert.equal(run.prior, null);
  assert.deepEqual(
    run.weeks.map((w) => [w.status, w.kcal, w.priorSource]),
    [
      ['warming', null, null],
      ['ok', 2600, 'observation'],
      ['ok', 2600, 'observation'],
    ],
  );
  assert.deepEqual(tdeeWeeks([], [], PROFILE, START), { prior: null, priorHevy: false, weeks: [] });
});

test('el kalman converge al gasto real del historial sintético y queda acotado', () => {
  const history = syntheticHistory({ seed: 11, start: START, weeks: 16, gaps: false, hevyWeights: 'none' });
  const run = tdeeWeeks(history.days, history.weights, history.profile, addDays(START, 16 * 7 - 1));
  const last = run.weeks.at(-1)!;
  assert.equal(last.status, 'ok');
  assert.ok(Math.abs(last.kcal! - SYNTHETIC_TDEE) < 200, `estimación ${last.kcal}`);
  assert.ok(Math.sqrt(last.variance!) < 200);
  assert.ok(run.weeks.every((w) => w.kcal === null || (w.kcal >= TDEE_LIMITS.min && w.kcal <= TDEE_LIMITS.max)));
  assert.equal(last.hevy_derived, false);
  const hevy = syntheticHistory({ seed: 11, start: START, weeks: 16, gaps: false, hevyWeights: 'sundays' });
  assert.equal(tdeeWeeks(hevy.days, hevy.weights, hevy.profile, addDays(START, 16 * 7 - 1)).weeks.at(-1)!.hevy_derived, true, 'un tdee con algún peso de hevy es de hevy');
});

test('objetivos: topes de ritmo, tope de paso de ±150, suelo, proteína, grasa mínima e hidratos de resto', () => {
  const base = { tdeeKcal: 2700, weightKg: 80, profile: PROFILE, year: 2026, previousKcal: null };
  assert.equal(goalRate({ kind: 'cut', ratePctPerWeek: 2 }), 1);
  assert.equal(goalRate({ kind: 'bulk', ratePctPerWeek: 1 }), 0.5);
  assert.equal(goalRate({ kind: 'maintain', ratePctPerWeek: 1 }), 0);

  const cut = macroTargets({ ...base, goal: { kind: 'cut', ratePctPerWeek: 0.5 } });
  assert.equal(cut.kcal, Math.round(2700 - (0.005 * 80 * 7700) / 7));
  assert.equal(cut.proteinG, 80 * 2.2);
  assert.deepEqual([cut.proteinMinG, cut.proteinMaxG], [80 * 1.6, 80 * 2.2]);
  assert.equal(cut.fatG, Math.max(80 * 0.6, (cut.kcal * 0.2) / 9));
  assert.ok(Math.abs(cut.carbsG * 4 + cut.proteinG * 4 + cut.fatG * 9 - cut.kcal) < 1e-6);

  const capped = macroTargets({ ...base, goal: { kind: 'cut', ratePctPerWeek: 1 }, previousKcal: 2600 });
  assert.deepEqual([capped.kcal, capped.stepCapped], [2450, true]);
  assert.equal(macroTargets({ ...base, goal: { kind: 'bulk', ratePctPerWeek: 0.5 }, previousKcal: 2600 }).kcal, 2750);

  const floored = macroTargets({ ...base, tdeeKcal: 1700, weightKg: 60, profile: { sex: 'female', birthYear: 1990, heightCm: 160 }, goal: { kind: 'cut', ratePctPerWeek: 1 } });
  assert.equal(floored.floored, true);
  assert.equal(floored.kcal, Math.round(floorKcal({ sex: 'female', birthYear: 1990, heightCm: 160 }, 60, 2026)));
  assert.equal(floorKcal({ sex: 'female', birthYear: 1950, heightCm: 150 }, 45, 2026), 1200, 'el bmr × 1,1 no llega: manda la constante');
  assert.equal(floorKcal({ sex: null, birthYear: null, heightCm: null }, 45, 2026), 1500, 'sin sexo, la constante más alta');
  assert.equal(floorKcal(PROFILE, 120, 2026), bmr(PROFILE, 120, 2026)! * 1.1);

  const tiny = macroTargets({ ...base, tdeeKcal: 1200, weightKg: 150, profile: { sex: null, birthYear: null, heightCm: null }, goal: { kind: 'cut', ratePctPerWeek: 1 } });
  assert.equal(tiny.carbsG, 0, 'los hidratos nunca son negativos');
});

test('objetivos propuestos: suelo, ritmo frente al tdee, tope de paso solo con kcal vigentes, proteína, grasa e hidratos', () => {
  // 80 kg: proteína 128–176 g, grasa ≥ 48 g; tdee 2.500 en corte → como mucho 880 kcal/día por debajo, 100 por encima
  const ref = { weightKg: 80, floorKcal: 1_700, tdeeKcal: 2_500, previousKcal: 2_300, goal: 'cut' as const };
  const ok = checkTargets({ kcal: 2_200, proteinG: 160, fatG: 70 }, ref);
  assert.deepEqual(ok, { issues: [], carbsG: 232.5 });
  assert.deepEqual(checkTargets({ kcal: 2_200, proteinG: 160, fatG: 70 }, { ...ref, previousKcal: 2_400 }).issues, ['kcal_step']);
  assert.deepEqual(checkTargets({ kcal: 2_200, proteinG: 160, fatG: 70 }, { ...ref, previousKcal: null }).issues, [], 'a mano, sin tope de paso');
  assert.deepEqual(checkTargets({ kcal: 1_600, proteinG: 160, fatG: 60 }, { ...ref, previousKcal: null }).issues, ['kcal_floor', 'kcal_rate']);
  assert.deepEqual(checkTargets({ kcal: 3_000, proteinG: 160, fatG: 70 }, { ...ref, previousKcal: null }).issues, ['kcal_rate']);
  assert.deepEqual(checkTargets({ kcal: 3_000, proteinG: 160, fatG: 70 }, { ...ref, previousKcal: null, tdeeKcal: null }).issues, [], 'sin tdee, sin tope de ritmo');
  assert.deepEqual(checkTargets({ kcal: 2_200, proteinG: 120, fatG: 70 }, ref).issues, ['protein_range']);
  assert.deepEqual(checkTargets({ kcal: 2_200, proteinG: 180, fatG: 70 }, ref).issues, ['protein_range']);
  assert.deepEqual(checkTargets({ kcal: 2_200, proteinG: 160, fatG: 45 }, ref).issues, ['fat_min'], 'menos de 0,6 g/kg');
  assert.deepEqual(checkTargets({ kcal: 2_200, proteinG: 160, fatG: 48 }, ref).issues, ['fat_min'], 'menos del 20 % de las kcal');
  assert.deepEqual(checkTargets({ kcal: 2_200, proteinG: 176, fatG: 180 }, ref), { issues: ['carbs_negative'], carbsG: 0 });
});

test('el ritmo según el objetivo: el tope del corte solo por abajo, el del volumen solo por arriba y mantener cerca del tdee', () => {
  // 80 kg y tdee 2.500: corte 1.620–2.600, mantener 2.400–2.600, volumen 2.400–2.940
  const ref = { weightKg: 80, floorKcal: 1_500, tdeeKcal: 2_500, previousKcal: null };
  const rate = (goal: GoalKind, kcal: number) => checkTargets({ kcal, proteinG: 160, fatG: 70 }, { ...ref, goal }).issues;
  const cases: [GoalKind, number, string[]][] = [
    ['cut', 1_650, []],
    ['cut', 1_600, ['kcal_rate']],
    ['cut', 2_550, []],
    ['cut', 2_500 + MAINTAIN_TOLERANCE_KCAL + 50, ['kcal_rate']],
    ['maintain', 2_450, []],
    ['maintain', 2_500 - MAINTAIN_TOLERANCE_KCAL - 50, ['kcal_rate']],
    ['maintain', 2_500 + MAINTAIN_TOLERANCE_KCAL + 50, ['kcal_rate']],
    ['bulk', 2_900, []],
    ['bulk', 2_350, ['kcal_rate']],
    ['bulk', 3_000, ['kcal_rate']],
  ];
  cases.forEach(([goal, kcal, issues]) => assert.deepEqual(rate(goal, kcal), issues, `${goal} ${kcal}`));
  assert.deepEqual(checkTargets({ kcal: 1_700, proteinG: 160, fatG: 70 }, { ...ref, floorKcal: 1_700, tdeeKcal: 1_500, goal: 'maintain' }).issues, [], 'un tdee bajo el suelo deja el suelo');
});
