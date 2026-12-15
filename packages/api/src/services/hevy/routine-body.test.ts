// el mapeo GET → PUT de una rutina: quita solo los campos de solo lectura de la spec, ordena por index, cambia solo las
// series efectivas del ejercicio y no escribe lo que tocaría más de lo que dice el cambio
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RoutineChange } from '@jevi/contracts';
import { checkRoutineChange, exerciseState, ROUTINE_READ_ONLY, routineChangeIssues, routineDrift, routinePutBody, routinePutShape, writableRoutineSchema } from './routine-body.js';

const NO_CHANGE: RoutineChange = { weightKg: null, repMin: null, repMax: null, restSeconds: null };
const set = (index: number, type: string, weight_kg: number | null, rep_range: { start: number; end: number } | null, extra = {}) => ({ index, type, weight_kg, rep_range, ...extra });
const routineOf = (exercises: unknown[]) => writableRoutineSchema.parse({ id: 'r', title: 't', updated_at: '2026-12-01T00:00:00Z', created_at: '2026-11-01T00:00:00Z', exercises });
const RANGE = { start: 8, end: 10 };
const routine = routineOf([
  { index: 1, title: 'b', exercise_template_id: 'B', rest_seconds: 60, sets: [set(0, 'normal', 20, null)] },
  {
    index: 0,
    title: 'a',
    exercise_template_id: 'A',
    rest_seconds: 90,
    sets: [set(1, 'normal', 60, RANGE, { x: 1 }), set(0, 'warmup', 30, null), set(2, 'dropset', 40, { start: 12, end: 15 })],
  },
]);

test('los campos de solo lectura son los del GET que el PUT no admite', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(ROUTINE_READ_ONLY).map(([level, keys]) => [level, [...keys].sort()])), {
    routine: ['created_at', 'id', 'updated_at'],
    exercise: ['index', 'title'],
    set: ['index'],
  });
});

test('el cuerpo va en el orden de index, con el rango nuevo solo en las series efectivas y lo desconocido tal cual', () => {
  assert.deepEqual(exerciseState(routine, 'A'), { weightKg: 60, repMin: 8, repMax: 10, restSeconds: 90 });
  const put = routinePutBody(routine, 'A', { ...NO_CHANGE, repMax: 11, restSeconds: 120 });
  assert.deepEqual(put, {
    body: {
      routine: {
        title: 't',
        exercises: [
          {
            exercise_template_id: 'A',
            rest_seconds: 120,
            sets: [
              { type: 'warmup', weight_kg: 30, rep_range: null },
              { type: 'normal', weight_kg: 60, rep_range: { start: 8, end: 11 }, x: 1 },
              { type: 'dropset', weight_kg: 40, rep_range: { start: 12, end: 15 } },
            ],
          },
          { exercise_template_id: 'B', rest_seconds: 60, sets: [{ type: 'normal', weight_kg: 20, rep_range: null }] },
        ],
      },
    },
  });
});

test('no hay cuerpo si el cambio tocaría más de lo que dice: series en rampa, el ejercicio dos veces, sin rango o rangos mezclados', () => {
  const ramping = routineOf([{ exercise_template_id: 'A', sets: [set(0, 'normal', 60, RANGE), set(1, 'normal', 70, RANGE), set(2, 'normal', 80, RANGE)] }]);
  assert.deepEqual(routineChangeIssues(ramping, 'A', { ...NO_CHANGE, weightKg: 82.5 }), ['mixed_weights']);
  assert.deepEqual(routinePutBody(ramping, 'A', { ...NO_CHANGE, weightKg: 82.5 }), { failure: 'unsupported' }, '60/70/80 no pasan a 82,5');
  assert.ok('body' in routinePutBody(ramping, 'A', { ...NO_CHANGE, repMax: 12 }), 'el rango sí: todas comparten 8-10');

  const backOff = routineOf([
    { exercise_template_id: 'A', sets: [set(0, 'normal', 100, RANGE)] },
    { exercise_template_id: 'A', sets: [set(0, 'normal', 80, RANGE)] },
  ]);
  assert.deepEqual(routinePutBody(backOff, 'A', { ...NO_CHANGE, restSeconds: 90 }), { failure: 'unsupported' }, 'una aparición de descarga del mismo ejercicio');

  const fixedReps = routineOf([{ exercise_template_id: 'A', sets: [set(0, 'normal', 60, RANGE), set(1, 'normal', 60, null)] }]);
  assert.deepEqual(routineChangeIssues(fixedReps, 'A', { ...NO_CHANGE, repMax: 12 }), ['mixed_ranges'], 'una serie de repeticiones fijas');
  assert.ok('body' in routinePutBody(fixedReps, 'A', { ...NO_CHANGE, weightKg: 62.5 }), 'el peso sí: todas a 60');

  const mixed = routineOf([{ exercise_template_id: 'A', sets: [set(0, 'normal', 60, RANGE), set(1, 'failure', 60, { start: 6, end: 8 })] }]);
  assert.deepEqual(routinePutBody(mixed, 'A', { ...NO_CHANGE, repMin: 6 }), { failure: 'unsupported' });

  assert.deepEqual(routinePutBody(routine, 'Z', { ...NO_CHANGE, restSeconds: 30 }), { failure: 'shape' }, 'el ejercicio no está');
  const warmups = routineOf([{ exercise_template_id: 'W', sets: [set(0, 'warmup', 20, null)] }]);
  assert.deepEqual(routineChangeIssues(warmups, 'W', { ...NO_CHANGE, weightKg: 25 }), ['no_working_sets']);
  assert.ok('body' in routinePutBody(warmups, 'W', { ...NO_CHANGE, restSeconds: 30 }), 'el descanso sí');
});

test('límites de un cambio: paso de peso max(5 kg, 10 %), peso que cambiar, rango resultante 1-50 y descanso', () => {
  const state: RoutineChange = { weightKg: 100, repMin: 8, repMax: 10, restSeconds: 90 };
  const check = (change: Partial<RoutineChange>, from = state) => checkRoutineChange(from, { ...NO_CHANGE, ...change });
  assert.deepEqual(check({ weightKg: 110 }), [], 'el 10 %');
  assert.deepEqual(check({ weightKg: 89.9 }), ['weight_step']);
  assert.deepEqual(check({ weightKg: 25 }, { ...state, weightKg: 20 }), [], '5 kg sobre un peso ligero');
  assert.deepEqual(check({ weightKg: 25.5 }, { ...state, weightKg: 20 }), ['weight_step']);
  assert.deepEqual(check({ weightKg: 5 }, { ...state, weightKg: null }), ['no_weight'], 'peso corporal o por tiempo');
  assert.deepEqual(check({ repMax: 7 }), ['rep_bounds'], 'tras aplicarlo, 8-7');
  assert.deepEqual(check({ repMin: 0 }), ['rep_bounds']);
  assert.deepEqual(check({ repMax: 51 }), ['rep_bounds']);
  assert.deepEqual(check({ repMin: 5, repMax: 12 }), []);
  assert.deepEqual(check({ repMax: 12 }, { ...state, repMin: null, repMax: null }), ['rep_bounds'], 'sin inicio que conservar');
  assert.deepEqual(check({ restSeconds: 0 }), []);
  assert.deepEqual(check({ restSeconds: 601 }), ['rest_bounds']);
  assert.deepEqual(check({ restSeconds: -1, weightKg: 130 }), ['weight_step', 'rest_bounds']);
  const uniform = routineOf([{ exercise_template_id: 'A', sets: [set(0, 'normal', 60, RANGE), set(1, 'normal', 60, RANGE)] }]);
  assert.deepEqual(routinePutBody(uniform, 'A', { ...NO_CHANGE, weightKg: 70 }), { failure: 'unsupported' }, 'el cuerpo del PUT lo vuelve a comprobar');
  const bodyweight = routineOf([{ exercise_template_id: 'P', sets: [set(0, 'normal', null, RANGE)] }]);
  assert.deepEqual(routineChangeIssues(bodyweight, 'P', { ...NO_CHANGE, weightKg: 5 }), ['no_weight']);
});

test('la deriva compara el re-GET sin sus campos de solo lectura con lo enviado y da solo rutas', () => {
  const sent = routinePutShape(routine);
  const echo = (mutate: (r: Record<string, unknown> & { exercises: Record<string, unknown>[] }) => void) => {
    const copy = structuredClone(routine) as Record<string, unknown> & { exercises: Record<string, unknown>[] };
    mutate(copy);
    return writableRoutineSchema.parse(copy);
  };
  assert.deepEqual(routineDrift(sent, echo(() => undefined)), [], 'el mismo cuerpo, con id, index, title y updated_at de más');
  assert.deepEqual(routineDrift(sent, echo((r) => (r.updated_at = '2026-12-02T00:00:00Z'))), [], 'updated_at es de solo lectura');
  assert.deepEqual(routineDrift(sent, echo((r) => ((r.exercises[1]!.sets as Record<string, unknown>[])[0]!.weight_kg = 61))), ['routine.exercises[0].sets[1].weight_kg']);
  assert.deepEqual(routineDrift(sent, echo((r) => (r.exercises[1]!.sets as unknown[]).pop())), ['routine.exercises[0].sets']);
  assert.deepEqual(routineDrift(sent, echo((r) => r.exercises.pop())), ['routine.exercises']);
  assert.deepEqual(routineDrift(sent, echo((r) => (r.folder = 3))), ['routine.folder']);
  assert.ok(!routineDrift(sent, echo((r) => (r.title = 'secreto'))).some((path) => path.includes('secreto')), 'nunca valores');
});
