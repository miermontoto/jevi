// bundles sobre historial sintético: goldens (JEVI_UPDATE_GOLDENS=1 los reescribe; revisa el diff), ids estables y
// únicos, hash verificable e independiente del orden de las entradas, la forma (todo dato en un Field con su
// hevy_derived) y la propagación de hevy_derived desde cada entrada
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { addDays, BUNDLE_SCHEMAS, type Goal, type MetricBundle } from '@jevi/contracts';
import { syntheticHistory } from '../synthetic.js';
import type { History } from '../types.js';
import { METRICS_VERSION } from '../version.js';
import { buildDayBundle } from './day.js';
import { nutritionOnly, verifyHash } from './fields.js';
import { buildWeekBundle } from './week.js';
import { buildWorkoutBundle } from './workout.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const UPDATE = process.env.JEVI_UPDATE_GOLDENS === '1';
const START = '2026-09-07';
const WEEKS = 12;
const AS_OF = addDays(START, WEEKS * 7 - 1);
const LAST_WEEK = addDays(START, (WEEKS - 1) * 7);
const GOAL: Goal = { kind: 'cut', ratePctPerWeek: 0.5 };
const OPTIONS = { asOf: AS_OF, goal: GOAL };
const history = syntheticHistory({ seed: 7, start: START, weeks: WEEKS });

function golden(name: string, value: unknown) {
  const path = join(FIXTURES, `${name}.golden.json`);
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (UPDATE) writeFileSync(path, text);
  assert.equal(text, readFileSync(path, 'utf8'), `${name}: el bundle cambió; si es a propósito, sube METRICS_VERSION y regenera con JEVI_UPDATE_GOLDENS=1`);
}

const WORKOUT_IDS = history.workouts.map((w) => w.id);
const every = (h: History) => [
  ...Array.from({ length: WEEKS }, (_, i) => buildWeekBundle(h, OPTIONS, addDays(START, i * 7))),
  ...WORKOUT_IDS.map((id) => buildWorkoutBundle(h, OPTIONS, id)!),
  ...Array.from({ length: 14 }, (_, i) => buildDayBundle(h, OPTIONS, addDays(AS_OF, -i))),
];

// cada nodo con forma de campo (id y value), con su ruta
type Node = { path: string; node: Record<string, unknown> };
const fieldNodes = (value: unknown, path = ''): Node[] => {
  if (Array.isArray(value)) return value.flatMap((item, i) => fieldNodes(item, `${path}[${i}]`));
  if (!value || typeof value !== 'object') return [];
  const node = value as Record<string, unknown>;
  const own = 'id' in node && 'value' in node ? [{ path, node }] : [];
  return [...own, ...Object.entries(node).flatMap(([key, child]) => fieldNodes(child, `${path}.${key}`))];
};

test('goldens de los tres bundles y del que llega a una ia sin la aprobación de hevy', () => {
  const week = buildWeekBundle(history, OPTIONS, LAST_WEEK);
  golden('week', week);
  golden('week.nutrition-only', nutritionOnly(week));
  golden('workout', buildWorkoutBundle(history, OPTIONS, history.workouts.at(-1)!.id));
  golden('day', buildDayBundle(history, OPTIONS, addDays(AS_OF, -3)));
});

test('cada bundle lleva su esquema y la versión del motor, y su hash verifica', () => {
  const bundles = every(history);
  assert.deepEqual(new Set(bundles.map((b) => b.schema)), new Set(Object.values(BUNDLE_SCHEMAS)));
  bundles.forEach((b) => {
    assert.equal(b.metricsVersion, METRICS_VERSION);
    assert.match(b.hash, /^[0-9a-f]{64}$/);
    assert.ok(verifyHash(b), b.schema);
  });
  const week = buildWeekBundle(history, OPTIONS, LAST_WEEK);
  assert.equal(verifyHash({ ...week, fields: { ...week.fields, intake: null } }), false, 'cualquier cambio rompe el hash');
});

test('ids estables: únicos en cada bundle, iguales entre construcciones e independientes del orden de las entradas', () => {
  const reversed: History = {
    ...history,
    templates: [...history.templates].reverse(),
    repRanges: [...history.repRanges].reverse(),
    workouts: [...history.workouts].reverse(),
    weights: [...history.weights].reverse(),
    days: [...history.days].reverse(),
  };
  const original = every(history);
  const shuffled = every(reversed);
  original.forEach((bundle, i) => {
    const ids = fieldNodes(bundle.fields).map(({ node }) => node.id as string);
    assert.equal(new Set(ids).size, ids.length, `${bundle.schema}: ids repetidos`);
    assert.equal(bundle.hash, shuffled[i]!.hash, `${bundle.schema}: el orden de las entradas cambió el bundle`);
  });
  assert.deepEqual(every(syntheticHistory({ seed: 7, start: START, weeks: WEEKS })), original, 'misma semilla, mismos bundles');
});

test('forma: todo dato va en un Field con hevy_derived booleano, y fuera de fields solo hay metadatos', () => {
  const META = { [BUNDLE_SCHEMAS.week]: ['weekStart', 'weekEnd'], [BUNDLE_SCHEMAS.workout]: [], [BUNDLE_SCHEMAS.day]: ['date'] } as const;
  every(history).forEach((bundle: MetricBundle) => {
    assert.deepEqual(Object.keys(bundle).sort(), ['asOf', 'fields', 'hash', 'hevy_derived', 'metricsVersion', 'schema', ...META[bundle.schema]].sort());
    Object.entries(bundle.fields).forEach(([key, value]) => {
      const items = Array.isArray(value) ? value : value === null ? [] : [value];
      items.forEach((item) => {
        assert.deepEqual(Object.keys(item as object).sort(), ['hevy_derived', 'id', 'value'], `${bundle.schema}.${key}`);
        assert.equal(typeof (item as { hevy_derived: unknown }).hevy_derived, 'boolean', `${bundle.schema}.${key}`);
      });
    });
    assert.ok(
      fieldNodes(bundle.fields).every(({ path }) => /^\.\w+(\[\d+\])?$/.test(path)),
      `${bundle.schema}: un Field anidado dentro de otro no lo ve la puerta`,
    );
  });
});

test('hevy_derived se propaga: entrenos y plantillas de hevy marcan todo el entreno; un peso de hevy, tendencia, tdee y objetivos', () => {
  const manual = syntheticHistory({ seed: 7, start: START, weeks: WEEKS, hevyWeights: 'none' });
  const week = buildWeekBundle(manual, OPTIONS, LAST_WEEK).fields;
  [week.intake, week.weight, week.weightSlope, week.tdee, week.targets, week.nextTargets].forEach((f) => assert.equal(f?.hevy_derived, false, f?.id));
  [week.training, week.deload, week.quality, ...week.volume, ...week.exercises, ...week.prs, ...week.progression].forEach((f) => assert.equal(f?.hevy_derived, true, f?.id));
  assert.deepEqual(
    week.anchors.map((a) => [a.value.dimension, a.hevy_derived]),
    [
      ['logging', false],
      ['energy', false],
      ['protein', false],
      ['weight_rate', false],
      ['training_volume', true],
      ['progression', true],
    ],
  );

  // un solo peso de hevy, el primero: la tendencia y el tdee (y lo que sale de ellos) lo arrastran para siempre
  const first = { ...manual, weights: manual.weights.map((w, i) => (i === 0 ? { ...w, hevy_derived: true } : w)) };
  const tainted = buildWeekBundle(first, OPTIONS, LAST_WEEK).fields;
  [tainted.weight, tainted.tdee, tainted.targets, tainted.nextTargets].forEach((f) => assert.equal(f?.hevy_derived, true, f?.id));
  assert.equal(tainted.weightSlope?.hevy_derived, false, 'la pendiente solo mira sus 14 días');
  assert.equal(tainted.intake?.hevy_derived, false);

  // entrenos que no son de hevy (el escaparate): nada de hevy
  const showcase = syntheticHistory({ seed: 7, start: START, weeks: WEEKS, hevyWorkouts: false, hevyWeights: 'none' });
  every(showcase).forEach((b) => assert.equal(b.hevy_derived, false, b.schema));
});

test('los de peso corporal heredan el hevy_derived del peso con el que se calcula su carga', () => {
  const plain = syntheticHistory({ seed: 7, start: START, weeks: WEEKS, hevyWorkouts: false, hevyWeights: 'all' });
  const fields = buildWeekBundle(plain, OPTIONS, LAST_WEEK).fields;
  const byTitle = new Map(fields.exercises.map((f) => [f.value.title, f.hevy_derived]));
  assert.equal(byTitle.get('Weighted Dips'), true);
  assert.equal(byTitle.get('Push Up'), true);
  assert.equal(byTitle.get('Bench Press'), false);
});
