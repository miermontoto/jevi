// métricas de entreno con casos a mano: carga por tipo, e1rm rts y epley, clases de serie, récords con retención,
// series fraccionarias y zonas, y cada rama de la doble progresión
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExerciseType, SetType } from '@jevi/contracts';
import { EMPTY_BODY_PROFILE } from '@jevi/contracts';
import type { History, SetInput, TemplateInput, WorkoutInput } from '../types.js';
import type { Exposure } from './exposures.js';
import { progressionFor, routineProgressions } from './progression.js';
import { personalRecords } from './prs.js';
import { bestE1rm, classifySets, e1rm, setLoad } from './sets.js';
import { RP_LANDMARKS, tallyMuscles, volumeZone } from './volume.js';

const set = (weightKg: number | null, reps: number | null, rpe: number | null = null, type: SetType = 'normal'): SetInput => ({ type, weightKg, reps, rpe, durationS: null, distanceM: null });
const template = (type: ExerciseType, primary: string, secondary: string[] = []): TemplateInput => ({ id: 'syn-t', title: 'T', type, primary, secondary, hevy_derived: false });

let day = 0;
const exposure = (sets: SetInput[], { type = 'weight_reps' as ExerciseType, bodyweight = null as number | null, tpl = template('weight_reps', 'chest') } = {}): Exposure => {
  const classified = classifySets(sets, type, bodyweight);
  day += 1;
  return {
    workoutId: `syn-w-${day}`,
    date: `2026-10-${String(day).padStart(2, '0')}`,
    startMs: day,
    templateId: 'syn-t',
    title: 'T',
    type,
    template: { ...tpl, type },
    sets: classified,
    best: bestE1rm(classified),
    hevy_derived: false,
  };
};
const near = (actual: number | null | undefined, expected: number, digits = 1) => assert.equal(Number(actual?.toFixed(digits)), Number(expected.toFixed(digits)));

test('la carga es weight_kg o el peso corporal ± lastre; sin peso corporal o sin carga, null', () => {
  assert.equal(setLoad('weight_reps', 100, 80), 100);
  assert.equal(setLoad('bodyweight_reps', 10, 80), 90);
  assert.equal(setLoad('reps_only', null, 80), 80);
  assert.equal(setLoad('bodyweight_assisted_reps', 25, 80), 55);
  assert.equal(setLoad('bodyweight_assisted_reps', 95, 80), 0);
  assert.equal(setLoad('bodyweight_reps', 10, null), null);
  assert.equal(setLoad('duration', 20, 80), null);
  assert.equal(setLoad('distance_duration', null, 80), null);
});

test('e1rm: rts con rpe de 6,5 a 10 y hasta 12 repeticiones; si no, epley con tope de 12', () => {
  assert.deepEqual(e1rm(100, 1, 10), { kg: 100, method: 'rts' });
  near(e1rm(100, 3, 8)?.kg, 100 / 0.863);
  near(e1rm(100, 12, 6.5)?.kg, 100 / 0.586);
  near(e1rm(100, 5, 8.25)?.kg, 100 / ((0.824 + 0.811) / 2), 2);
  assert.equal(e1rm(100, 5, 6)?.method, 'epley', 'rpe 6 queda fuera de la tabla');
  assert.deepEqual(e1rm(100, 5, null), { kg: 100 * (1 + 5 / 30), method: 'epley' });
  assert.deepEqual(e1rm(100, 15, 9), { kg: 100 * (1 + 12 / 30), method: 'epley' }, 'más de 12: epley con 12');
  assert.deepEqual(e1rm(100, 1, null), { kg: 100, method: 'epley' }, 'una sola repetición es el propio peso');
  assert.equal(e1rm(0, 5, 8), null);
  assert.equal(e1rm(100, 0, 8), null);
});

test('clases de serie: calentamiento 0, dropset 0,5, fallo es rpe 10 y un calentamiento probable se marca y no cuenta', () => {
  const sets = classifySets([set(40, 8), set(20, 10, null, 'warmup'), set(100, 5, 8), set(100, 5, null, 'failure'), set(70, 8, null, 'dropset')], 'weight_reps', null);
  assert.deepEqual(
    sets.map((s) => [s.factor, s.probableWarmup]),
    [
      [0, true],
      [0, false],
      [1, false],
      [1, false],
      [0.5, false],
    ],
  );
  assert.equal(sets[3]!.rpe, 10);
  near(sets[3]!.e1rmKg, 100 / 0.863);
  assert.equal(sets[4]!.e1rmKg, null, 'un dropset no estima 1rm');
  assert.equal(classifySets([set(100, 5), set(50, 10)], 'weight_reps', null)[1]!.probableWarmup, false, 'después de la carga máxima no es calentamiento');
  assert.equal(classifySets([set(null, 12)], 'reps_only', 80)[0]!.loadKg, 80);
});

test('récords: la primera es referencia, un salto de más del 15 % se retiene y se confirma o se rechaza', () => {
  const at = (kg: number, reps = 1, rpe = 10) => exposure([set(kg, reps, rpe)]);
  const sessions = [at(100), at(105), at(125), at(120), at(126)];
  const confirmed = personalRecords(sessions);
  assert.deepEqual(
    confirmed.map((pr) => [pr.e1rmKg, pr.status, pr.previousKg]),
    [
      [105, 'confirmed', 100],
      [125, 'confirmed', 105],
      [126, 'confirmed', 125],
    ],
  );
  assert.deepEqual([confirmed[1]!.date, confirmed[1]!.resolvedOn], [sessions[2]!.date, sessions[3]!.date], 'el salto lo confirma la exposición siguiente (≥ 95 %)');

  // la errata no confirma en 3 exposiciones: rechazada, y los récords normales siguen contra el mejor de verdad
  const typo = personalRecords([at(100), at(160), at(101), at(100), at(102)]);
  assert.deepEqual(
    typo.map((pr) => [pr.e1rmKg, pr.status]),
    [
      [160, 'rejected'],
      [101, 'confirmed'],
      [102, 'confirmed'],
    ],
  );
  assert.equal(typo[0]!.resolvedOn, typo[2]!.date);
  assert.deepEqual(
    personalRecords([at(100), at(130)]).map((pr) => [pr.status, pr.resolvedOn]),
    [['held', null]],
  );
  assert.deepEqual(personalRecords([at(100)]), [], 'una sola exposición no es récord');
});

test('series fraccionarias: principal 1 y secundario 0,5 por el peso de cada serie; zonas en sus bordes', () => {
  const tpl = template('weight_reps', 'chest', ['triceps', 'shoulders']);
  const tally = tallyMuscles([exposure([set(20, 10, null, 'warmup'), set(100, 8), set(100, 8), set(70, 10, null, 'dropset')], { tpl })]);
  assert.deepEqual(Object.fromEntries([...tally].map(([muscle, t]) => [muscle, t.sets])), { chest: 2.5, triceps: 1.25, shoulders: 1.25 });
  assert.equal(tallyMuscles([exposure([set(100, 8)], { tpl: template('weight_reps', 'cardio') })]).size, 0, 'cardio no tiene umbrales');

  const chest = RP_LANDMARKS.chest;
  assert.deepEqual(
    [0, chest.mv - 1, chest.mv, chest.mev, chest.mavHigh, chest.mavHigh + 1, chest.mrv, chest.mrv + 1].map((sets) => volumeZone(sets, chest)),
    ['under', 'under', 'maintenance', 'productive', 'productive', 'high', 'high', 'over'],
  );
  assert.equal(volumeZone(0, RP_LANDMARKS.glutes), 'maintenance', 'con mv 0, cero series mantienen');
});

test('doble progresión: cada motivo de espera y cada propuesta', () => {
  const range = { templateId: 'syn-t', min: 8, max: 10, hevy_derived: false };
  const top = (kg: number | null, rpe: number | null = 8, reps = 10) => [set(kg, reps, rpe), set(kg, reps, rpe)];
  const run = (...sessions: SetInput[][]) => progressionFor(sessions.map((sets) => exposure(sets)), range);
  const typed = (type: ExerciseType, ...sessions: SetInput[][]) =>
    progressionFor(
      sessions.map((sets) => exposure(sets, { type, bodyweight: 80 })),
      range,
    );

  assert.deepEqual([run(top(80), top(80))?.action, run(top(80), top(80))?.toKg], ['add_load', 82.5]);
  assert.equal(run(top(80))?.reason, 'one_exposure');
  assert.equal(run(top(80), [set(80, 10, 8), set(80, 9, 8)])?.reason, 'below_top');
  assert.equal(run(top(80), top(80, 9))?.reason, 'rpe_high');
  assert.equal(run(top(80), top(80, null))?.reason, 'rpe_missing');
  assert.equal(run(top(80), [set(80, 10, null, 'failure')])?.reason, 'rpe_high', 'un fallo sin rpe es rpe 10');
  assert.equal(run(top(80), top(82.5))?.reason, 'load_changed');
  assert.equal(run(top(80), [set(40, 10, 8, 'warmup')])?.reason, 'no_working_sets');
  assert.deepEqual([typed('reps_only', top(null), top(null))?.action, typed('reps_only', top(null), top(null))?.reps], ['add_rep', 11], 'sin carga que cambiar, +1 repetición');
  assert.deepEqual([typed('bodyweight_assisted_reps', top(20), top(20))?.action, typed('bodyweight_assisted_reps', top(20), top(20))?.toKg], ['reduce_assistance', 17.5]);
  assert.equal(typed('bodyweight_assisted_reps', top(0), top(0))?.action, 'add_rep', 'sin asistencia que quitar, una repetición más');
  assert.equal(typed('bodyweight_reps', top(10), top(10))?.toKg, 12.5, 'con lastre se sube el lastre');
});

test('doble progresión por rutina: cada rango con su propuesta, el último entreno y las series efectivas de las dos sesiones', () => {
  const workout = (id: string, date: string, bench: SetInput[]): WorkoutInput => ({
    id,
    title: 'W',
    date,
    startMs: Date.parse(date),
    durationMin: 60,
    exercises: [
      { templateId: 'syn-bench', title: 'Bench', sets: bench },
      { templateId: 'syn-squat', title: 'Squat', sets: [set(100, 6, 8), set(100, 6, 8)] },
    ],
    hevy_derived: true,
  });
  const working = [set(40, 10, null, 'warmup'), set(80, 10, 8), set(80, 10, 7.5)];
  const history: History = {
    profile: EMPTY_BODY_PROFILE,
    templates: [],
    repRanges: [],
    workouts: [workout('syn-w-a', '2026-10-01', working), workout('syn-w-b', '2026-10-04', working), workout('syn-w-c', '2026-10-09', [set(80, 9, 8)])],
    weights: [],
    days: [],
  };
  const ranges = [
    { templateId: 'syn-bench', min: 8, max: 10, hevy_derived: true, routine: 'syn-r1' },
    { templateId: 'syn-squat', min: 6, max: 8, hevy_derived: true, routine: 'syn-r1' },
    { templateId: 'syn-bench', min: 6, max: 10, hevy_derived: true, routine: 'syn-r2' },
  ];
  const found = routineProgressions(history, '2026-10-05', ranges);
  assert.deepEqual(
    found.map((p) => [p.range.routine, p.progression.action, p.progression.toKg, p.workoutId]),
    [
      ['syn-r1', 'add_load', 82.5, 'syn-w-b'],
      ['syn-r2', 'add_load', 82.5, 'syn-w-b'],
    ],
    'la sentadilla no llega a lo alto de su rango; lo posterior a asOf no cuenta',
  );
  assert.deepEqual(found[0]!.sessions, [
    { date: '2026-10-01', sets: [{ weightKg: 80, reps: 10, rpe: 8 }, { weightKg: 80, reps: 10, rpe: 7.5 }] },
    { date: '2026-10-04', sets: [{ weightKg: 80, reps: 10, rpe: 8 }, { weightKg: 80, reps: 10, rpe: 7.5 }] },
  ]);
  assert.deepEqual(routineProgressions(history, '2026-10-09', ranges), [], 'la última sesión se quedó por debajo');
});
