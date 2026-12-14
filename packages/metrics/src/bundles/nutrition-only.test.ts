// nutritionOnly es la puerta legal (los términos de hevy: sus datos no llegan a una ia sin su aprobación), así que se
// prueba a fondo sobre muchas semillas y los tres bundles: no queda nada marcado, lo no marcado sigue intacto, el
// resultado no depende de ningún dato de hevy (no interferencia: cambiarlos todos no lo mueve), ningún texto de
// hevy se cuela, y falla cerrado ante un campo sin hevy_derived válido
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, type Goal, type MetricBundle, type WeekBundle } from '@jevi/contracts';
import { syntheticHistory, type SyntheticOptions } from '../synthetic.js';
import type { History } from '../types.js';
import { buildDayBundle } from './day.js';
import { nutritionOnly, verifyHash } from './fields.js';
import { buildWeekBundle } from './week.js';
import { buildWorkoutBundle } from './workout.js';

const START = '2026-09-07';
const WEEKS = 10;
const AS_OF = addDays(START, WEEKS * 7 - 1);
const GOALS: readonly Goal[] = [
  { kind: 'cut', ratePctPerWeek: 0.75 },
  { kind: 'maintain', ratePctPerWeek: 0 },
  { kind: 'bulk', ratePctPerWeek: 0.25 },
];
const SEEDS = Array.from({ length: 8 }, (_, i) => i + 1);
const WEIGHT_MODES: readonly NonNullable<SyntheticOptions['hevyWeights']>[] = ['none', 'sundays', 'all'];

const weekBundles = (h: History, goal: Goal) => Array.from({ length: WEEKS }, (_, i) => buildWeekBundle(h, { asOf: AS_OF, goal }, addDays(START, i * 7)));
const dayBundles = (h: History, goal: Goal) => Array.from({ length: WEEKS * 7 }, (_, i) => buildDayBundle(h, { asOf: AS_OF, goal }, addDays(START, i)));
const workoutBundles = (h: History, goal: Goal) => h.workouts.map((w) => buildWorkoutBundle(h, { asOf: AS_OF, goal }, w.id)!);
const scenarios = SEEDS.flatMap((seed, i) => {
  const history = syntheticHistory({ seed, start: START, weeks: WEEKS, hevyWeights: WEIGHT_MODES[i % WEIGHT_MODES.length], gaps: i % 2 === 0 });
  return [{ seed, history, goal: GOALS[i % GOALS.length]! }];
});

// todos los valores de hevy_derived del árbol
const flags = (node: unknown): unknown[] =>
  Array.isArray(node) ? node.flatMap(flags) : node && typeof node === 'object' ? Object.entries(node).flatMap(([key, value]) => (key === 'hevy_derived' ? [value] : flags(value))) : [];

// los campos de fields con su ruta
const fieldsOf = (bundle: MetricBundle) =>
  Object.entries(bundle.fields).flatMap(([key, value]) =>
    (Array.isArray(value) ? value : value === null ? [] : [value]).map((f: { id: string; hevy_derived: boolean }) => ({ key, field: f })),
  );

// todos los datos de hevy cambiados (cargas, repeticiones, rpe, títulos, ids, músculos, rangos, kg de los pesos) y
// un entreno de hevy más; las fechas de los pesos se mantienen (su presencia no es un valor)
function perturbHevy(h: History): History {
  const rename = (id: string) => `${id}-x`;
  return {
    ...h,
    templates: h.templates.map((t) => (t.hevy_derived ? { ...t, id: rename(t.id), title: `${t.title} (otro)`, primary: 'chest', secondary: ['biceps'] } : t)),
    repRanges: h.repRanges.map((r) => (r.hevy_derived ? { ...r, templateId: rename(r.templateId), min: r.min + 2, max: r.max + 3 } : r)),
    workouts: [
      ...h.workouts.map((w) =>
        w.hevy_derived
          ? {
              ...w,
              id: rename(w.id),
              title: 'Otro',
              durationMin: w.durationMin + 7,
              exercises: w.exercises.map((e) => ({
                ...e,
                templateId: h.templates.find((t) => t.id === e.templateId)?.hevy_derived ? rename(e.templateId) : e.templateId,
                title: `${e.title}!`,
                sets: e.sets.map((s) => ({ ...s, weightKg: s.weightKg === null ? 5 : s.weightKg * 1.3, reps: (s.reps ?? 0) + 2, rpe: s.rpe === null ? 9 : null })),
              })),
            }
          : w,
      ),
      ...h.workouts.filter((w) => w.hevy_derived).slice(0, 1).map((w) => ({ ...w, id: 'syn-extra', date: addDays(w.date, 1), startMs: w.startMs + 86_400_000 })),
    ],
    weights: h.weights.map((w) => (w.hevy_derived ? { ...w, kg: w.kg + 3.3 } : w)),
  };
}

test('no queda ningún campo de hevy, el bundle queda sin hevy_derived y su hash verifica; es idempotente', () => {
  scenarios.forEach(({ seed, history, goal }) => {
    [...weekBundles(history, goal), ...dayBundles(history, goal), ...workoutBundles(history, goal)].forEach((bundle) => {
      const before = structuredClone(bundle);
      const stripped = nutritionOnly(bundle);
      assert.deepEqual(bundle, before, 'no muta la entrada');
      assert.deepEqual(new Set(flags(stripped.fields)), new Set(flags(stripped.fields).length ? [false] : []), `semilla ${seed} ${bundle.schema}`);
      assert.equal(stripped.hevy_derived, false);
      assert.ok(verifyHash(stripped));
      assert.deepEqual(nutritionOnly(stripped), stripped);
      if (!bundle.hevy_derived) assert.deepEqual(stripped, bundle, 'sin nada de hevy no cambia nada, ni el hash');
    });
  });
});

test('lo que no es de hevy sigue intacto en su sitio y lo que sí desaparece entero', () => {
  scenarios.forEach(({ history, goal }) => {
    [...weekBundles(history, goal), ...dayBundles(history, goal).slice(-7), ...workoutBundles(history, goal).slice(-2)].forEach((bundle) => {
      const stripped = nutritionOnly(bundle);
      const kept = new Map(fieldsOf(stripped).map(({ field }) => [field.id, field]));
      fieldsOf(bundle).forEach(({ key, field }) => {
        if (field.hevy_derived) assert.equal(kept.has(field.id), false, `${key}: ${field.id}`);
        else assert.deepEqual(kept.get(field.id), field, `${key}: ${field.id}`);
      });
      Object.entries(bundle.fields).forEach(([key, value]) => {
        const after: unknown = Object.entries(stripped.fields).find(([k]) => k === key)?.[1];
        if (Array.isArray(value)) assert.ok(Array.isArray(after), key);
        else if (value && (value as { hevy_derived: boolean }).hevy_derived) assert.equal(after, null, key);
      });
    });
  });
});

test('no interferencia: cambiar todos los datos de hevy no mueve nada de lo que sale de la puerta', () => {
  scenarios.forEach(({ seed, history, goal }) => {
    const changed = perturbHevy(history);
    const pairs: [MetricBundle[], MetricBundle[]][] = [
      [weekBundles(history, goal), weekBundles(changed, goal)],
      [dayBundles(history, goal), dayBundles(changed, goal)],
    ];
    pairs.forEach(([original, other]) =>
      original.forEach((bundle, i) => assert.deepEqual(nutritionOnly(other[i]!), nutritionOnly(bundle), `semilla ${seed} ${bundle.schema} #${i}`)),
    );
    // y los cambios sí se notaban antes de la puerta (la prueba no es trivial)
    assert.notDeepEqual(weekBundles(changed, goal).at(-1), weekBundles(history, goal).at(-1));
  });
});

test('un entreno de hevy pasa vacío: ni ids, ni títulos, ni ejercicios', () => {
  const { history, goal } = scenarios[0]!;
  const texts = [
    ...history.workouts.flatMap((w) => [w.id, w.title, ...w.exercises.map((e) => e.title)]),
    ...history.templates.flatMap((t) => [t.id, t.title]),
  ];
  workoutBundles(history, goal).forEach((bundle) => {
    const stripped = nutritionOnly(bundle);
    assert.deepEqual(stripped.fields, { workout: null, exercises: [], volume: [], prs: [], progression: [], anchors: [] });
  });
  [...weekBundles(history, goal), ...dayBundles(history, goal)].forEach((bundle) => {
    const json = JSON.stringify(nutritionOnly(bundle));
    texts.forEach((text) => assert.equal(json.includes(`"${text}"`) || json.includes(`.${text}"`), false, `${bundle.schema}: ${text}`));
  });
});

test('sin pesos de hevy, peso, tdee y objetivos pasan la puerta; el entreno no', () => {
  const history = syntheticHistory({ seed: 3, start: START, weeks: WEEKS, hevyWeights: 'none' });
  const fields = nutritionOnly(buildWeekBundle(history, { asOf: AS_OF, goal: GOALS[0]! }, addDays(START, (WEEKS - 1) * 7))).fields;
  ['intake', 'weight', 'weightSlope', 'tdee', 'targets', 'nextTargets'].forEach((key) => assert.notEqual(fields[key as keyof typeof fields], null, key));
  assert.deepEqual([fields.training, fields.deload, fields.quality, fields.volume, fields.exercises, fields.prs, fields.progression], [null, null, null, [], [], [], []]);
  assert.deepEqual(
    fields.anchors.map((a) => a.value.dimension),
    ['logging', 'energy', 'protein', 'weight_rate'],
  );
});

test('falla cerrado: un campo sin hevy_derived válido o un valor marcado por dentro también se quita', () => {
  const bundle = buildWeekBundle(syntheticHistory({ seed: 3, start: START, weeks: 3, hevyWeights: 'none' }), { asOf: addDays(START, 20), goal: GOALS[0]! }, addDays(START, 14));
  const forged = {
    ...bundle,
    fields: {
      ...bundle.fields,
      weight: { ...bundle.fields.weight!, hevy_derived: undefined },
      tdee: { ...bundle.fields.tdee!, hevy_derived: 'false' },
      intake: { ...bundle.fields.intake!, value: { ...bundle.fields.intake!.value, days: [{ ...bundle.fields.intake!.value.days[0]!, hevy_derived: true }] } },
      anchors: [...bundle.fields.anchors, { id: 'anchor.x', value: { dimension: 'logging', score: 5, basis: [] } }],
    },
  } as unknown as WeekBundle;
  const stripped = nutritionOnly(forged);
  assert.equal(stripped.fields.weight, null);
  assert.equal(stripped.fields.tdee, null);
  assert.deepEqual(stripped.fields.intake?.value.days, []);
  assert.equal(stripped.fields.anchors.length, bundle.fields.anchors.filter((a) => !a.hevy_derived).length);
  assert.equal(stripped.hevy_derived, false);
});
