// el mapeo GET → PUT de una rutina: quita solo los campos de solo lectura de la spec, ordena por index, cambia solo las
// series efectivas del ejercicio y no escribe lo que no puede
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changeLanded, exerciseState, ROUTINE_READ_ONLY, routinePutBody, writableRoutineSchema } from './routine-body.js';

const NO_CHANGE = { weightKg: null, repMin: null, repMax: null, restSeconds: null };
const routine = writableRoutineSchema.parse({
  id: 'r',
  title: 't',
  updated_at: '2026-12-01T00:00:00Z',
  created_at: '2026-11-01T00:00:00Z',
  exercises: [
    { index: 1, title: 'b', exercise_template_id: 'B', rest_seconds: 60, sets: [{ index: 0, type: 'normal', weight_kg: 20, rep_range: null }] },
    {
      index: 0,
      title: 'a',
      exercise_template_id: 'A',
      rest_seconds: 90,
      sets: [
        { index: 1, type: 'normal', weight_kg: 60, rep_range: null, x: 1 },
        { index: 0, type: 'normal', weight_kg: 60, rep_range: { start: 8, end: 10 } },
        { index: 2, type: 'dropset', weight_kg: 40, rep_range: { start: 12, end: 15 } },
      ],
    },
  ],
});

test('los campos de solo lectura son los del GET que el PUT no admite', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(ROUTINE_READ_ONLY).map(([level, keys]) => [level, [...keys].sort()])), {
    routine: ['created_at', 'id', 'updated_at'],
    exercise: ['index', 'title'],
    set: ['index'],
  });
});

test('el cuerpo va en el orden de index, con el rango nuevo solo en las series efectivas (sin rango, el del ejercicio)', () => {
  assert.deepEqual(exerciseState(routine, 'A'), { weightKg: 60, repMin: 8, repMax: 10, restSeconds: 90 });
  const body = routinePutBody(routine, 'A', { ...NO_CHANGE, repMax: 11, restSeconds: 120 })!;
  assert.deepEqual(body, {
    routine: {
      title: 't',
      exercises: [
        {
          exercise_template_id: 'A',
          rest_seconds: 120,
          sets: [
            { type: 'normal', weight_kg: 60, rep_range: { start: 8, end: 11 } },
            { type: 'normal', weight_kg: 60, rep_range: { start: 8, end: 11 }, x: 1 },
            { type: 'dropset', weight_kg: 40, rep_range: { start: 12, end: 15 } },
          ],
        },
        { exercise_template_id: 'B', rest_seconds: 60, sets: [{ type: 'normal', weight_kg: 20, rep_range: null }] },
      ],
    },
  });
  assert.equal(changeLanded(routine, 'A', { ...NO_CHANGE, repMax: 11 }), false);
});

test('sin el ejercicio, o con un cambio de series y ninguna efectiva, no hay cuerpo', () => {
  assert.equal(routinePutBody(routine, 'Z', { ...NO_CHANGE, restSeconds: 30 }), null);
  const warmups = writableRoutineSchema.parse({ ...routine, exercises: [{ exercise_template_id: 'W', sets: [{ type: 'warmup', weight_kg: 20 }] }] });
  assert.equal(routinePutBody(warmups, 'W', { ...NO_CHANGE, weightKg: 25 }), null);
  assert.ok(routinePutBody(warmups, 'W', { ...NO_CHANGE, restSeconds: 30 }), 'el descanso sí');
});
