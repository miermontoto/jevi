// el generador: misma semilla, mismo historial; y su guion recorre cada rama de las métricas a través de los bundles
// (si un cambio deja una rama sin cubrir, los goldens dejarían de probarla)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays,
  E1RM_METHODS,
  PR_STATUSES,
  PROGRESSION_ACTIONS,
  PROGRESSION_HOLDS,
  SET_TYPES,
  TDEE_PAUSE_REASONS,
  TDEE_PRIOR_SOURCES,
  TDEE_STATUSES,
  VOLUME_ZONES,
  ANCHOR_DIMENSIONS,
  type Goal,
} from '@jevi/contracts';
import { buildDayBundle } from './bundles/day.js';
import { buildWeekBundle } from './bundles/week.js';
import { buildWorkoutBundle } from './bundles/workout.js';
import { syntheticHistory } from './synthetic.js';
import type { History } from './types.js';

const START = '2026-09-07';
const WEEKS = 12;
const AS_OF = addDays(START, WEEKS * 7 - 1);
const MIN_WEEKS = 8;
const SEEDS = [7, 13, 42];

const weeks = (h: History, goal: Goal) => Array.from({ length: WEEKS }, (_, i) => buildWeekBundle(h, { asOf: AS_OF, goal }, addDays(START, i * 7)).fields);

test('misma semilla, mismo historial; otra semilla, otro', () => {
  assert.deepEqual(syntheticHistory({ seed: 5, start: START }), syntheticHistory({ seed: 5, start: START }));
  assert.notDeepEqual(syntheticHistory({ seed: 5, start: START }), syntheticHistory({ seed: 6, start: START }));
});

test('al menos 8 semanas de entrenos, pesos e ingestas, con días sin registrar', () => {
  const h = syntheticHistory({ seed: 5, start: START });
  const span = (dates: string[]) => (Date.parse(dates.at(-1)!) - Date.parse(dates[0]!)) / 86_400_000 + 1;
  [h.workouts.map((w) => w.date), h.weights.map((w) => w.date), h.days.map((d) => d.date)].forEach((dates) => assert.ok(span(dates) >= MIN_WEEKS * 7));
  assert.ok(h.days.length < WEEKS * 7, 'hay días sin registrar');
  assert.ok(h.weights.some((w) => w.hevy_derived) && h.weights.some((w) => !w.hevy_derived));
});

test('el guion cubre cada rama con cualquier semilla: estados del tdee, zonas, récords, progresión, descarga, clases de serie y anclas', () => {
  SEEDS.forEach((seed) => covers(syntheticHistory({ seed, start: START, weeks: WEEKS })));
});

function covers(history: History) {
  const cut = weeks(history, { kind: 'cut', ratePctPerWeek: 0.5 });
  const steep = weeks(history, { kind: 'cut', ratePctPerWeek: 1 });
  const noProfile = weeks({ ...history, profile: { sex: null, birthYear: null, heightCm: null } }, { kind: 'maintain', ratePctPerWeek: 0 });
  const workouts = history.workouts.map((w) => buildWorkoutBundle(history, { asOf: AS_OF, goal: { kind: 'bulk', ratePctPerWeek: 0.25 } }, w.id)!.fields);
  const days = Array.from({ length: WEEKS * 7 }, (_, i) => buildDayBundle(history, { asOf: AS_OF, goal: { kind: 'cut', ratePctPerWeek: 0.5 } }, addDays(START, i)).fields);
  const seen = (values: unknown[]) => new Set(values.filter((v) => v !== null && v !== undefined));

  assert.deepEqual(seen(cut.map((w) => w.tdee?.value.status)), new Set(TDEE_STATUSES));
  assert.deepEqual(seen(cut.map((w) => w.tdee?.value.reason)), new Set(TDEE_PAUSE_REASONS));
  assert.deepEqual(seen([...cut, ...noProfile].map((w) => w.tdee?.value.priorSource)), new Set(TDEE_PRIOR_SOURCES));
  assert.deepEqual(seen(cut.flatMap((w) => w.volume.map((v) => v.value.zone))), new Set(VOLUME_ZONES));
  assert.deepEqual(seen(cut.flatMap((w) => w.prs.map((p) => p.value.status))), new Set(PR_STATUSES));
  assert.deepEqual(seen(cut.flatMap((w) => w.progression.map((p) => p.value.action))), new Set(PROGRESSION_ACTIONS));
  assert.deepEqual(seen(cut.flatMap((w) => w.progression.map((p) => p.value.reason))), new Set(PROGRESSION_HOLDS));
  assert.deepEqual(seen(cut.map((w) => w.deload?.value.deload)), new Set([true, false]));
  assert.deepEqual(seen(cut.map((w) => w.targets?.value.stepCapped)), new Set([true, false]));
  assert.ok(steep.some((w) => w.targets?.value.floored), 'un recorte del 1 % toca el suelo');
  assert.deepEqual(seen(workouts.flatMap((w) => w.exercises.flatMap((e) => e.value.sets.map((s) => s.type)))), new Set(SET_TYPES));
  assert.deepEqual(seen(workouts.flatMap((w) => w.exercises.flatMap((e) => e.value.sets.map((s) => s.method)))), new Set(E1RM_METHODS));
  assert.ok(workouts.some((w) => w.exercises.some((e) => e.value.sets.some((s) => s.probableWarmup))));
  assert.ok(workouts.some((w) => w.exercises.some((e) => e.value.sets.length > 0 && e.value.bestE1rmKg === null)), 'un ejercicio por tiempo no estima 1rm');
  assert.deepEqual(seen(days.map((d) => d.intake?.value.status)), new Set(['complete', 'partial', 'unlogged']));
  assert.deepEqual(seen([...cut.flatMap((w) => w.anchors), ...workouts.flatMap((w) => w.anchors)].map((a) => a.value.dimension)), new Set(ANCHOR_DIMENSIONS));
}
