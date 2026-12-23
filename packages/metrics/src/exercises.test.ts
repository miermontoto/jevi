// la lista y la historia de ejercicios sobre el historial sintético: mismas cifras que el bundle del entreno, orden,
// corte por fecha y un ejercicio que nunca se hizo
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, DEFAULT_GOAL } from '@jevi/contracts';
import { buildWorkoutBundle } from './bundles/workout.js';
import { EXERCISE_RECENT_POINTS, exerciseHistory, exerciseList } from './exercises.js';
import { syntheticHistory } from './synthetic.js';

const START = '2026-01-05';
const WEEKS = 16;
const END = addDays(START, WEEKS * 7);
const history = syntheticHistory({ seed: 7, start: START, weeks: WEEKS, profile: { sex: 'male', birthYear: 1990, heightCm: 180 } });

test('la lista trae cada ejercicio una vez, del último entrenado al más antiguo', () => {
  const list = exerciseList(history, END);
  assert.deepEqual(new Set(list.map((e) => e.templateId)), new Set(history.workouts.flatMap((w) => w.exercises.map((e) => e.templateId))));
  assert.equal(new Set(list.map((e) => e.templateId)).size, list.length);
  assert.deepEqual(list.map((e) => e.lastDate), list.map((e) => e.lastDate).sort().reverse());
  assert.ok(list.every((e) => e.recentE1rmKg.length <= EXERCISE_RECENT_POINTS && (e.bestE1rmKg === null) === (e.recentE1rmKg.length === 0)));
});

test('la historia de un ejercicio dice lo mismo que el bundle de su entreno', () => {
  const { templateId, sessions } = exerciseList(history, END).find((e) => e.bestE1rmKg !== null)!;
  const detail = exerciseHistory(history, END, templateId)!;
  assert.equal(detail.sessions.length, sessions);
  assert.equal(detail.bestE1rmKg, Math.max(...detail.sessions.flatMap((s) => (s.bestE1rmKg === null ? [] : [s.bestE1rmKg]))));
  const latest = detail.sessions[0]!;
  const bundle = buildWorkoutBundle(history, { asOf: END, goal: DEFAULT_GOAL }, latest.workoutId)!;
  const same = bundle.fields.exercises.find((f) => f.value.templateId === templateId)!.value;
  assert.deepEqual(latest.sets, same.sets);
  assert.equal(latest.bestE1rmKg, same.bestE1rmKg);
  assert.deepEqual(detail.progression, bundle.fields.progression.find((f) => f.value.templateId === templateId)?.value ?? null);
});

test('nada posterior al corte, y null si nunca se hizo', () => {
  const cut = addDays(START, 20);
  const { templateId } = exerciseList(history, cut)[0]!;
  assert.ok(exerciseHistory(history, cut, templateId)!.sessions.every((s) => s.date <= cut));
  assert.equal(exerciseHistory(history, END, 'syn-nunca'), null);
});
