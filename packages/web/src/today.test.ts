// hoy: qué objetivos valen, lo que falta (también pasado el objetivo) y los días entrenados de la semana
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MacroTargets, Nutrients, Progression, UserTargets } from '@jevi/contracts';
import { fuelLine, fuelTargets, readyToProgress, trainedWeek } from './lib/today.ts';

const COMPUTED = { kcal: 2800, proteinG: 170, carbsG: 380, fatG: 65 } as MacroTargets;
const OWN = { kcal: 2500, proteinG: 160, carbsG: 300, fatG: 70, source: 'manual', setAt: 0 } as UserTargets;
const TOTALS = { kcal: 2600, protein: 120, carbs: 310, fat: 60 } as Nutrients;

test('los objetivos propios mandan sobre los calculados', () => {
  assert.equal(fuelTargets(OWN, COMPUTED)?.kcal, 2500);
  assert.deepEqual(fuelTargets(null, COMPUTED), { kcal: 2800, protein: 170, carbs: 380, fat: 65 });
  assert.equal(fuelTargets(null, null), null);
});

test('lo que falta sale negativo pasado el objetivo y null sin él', () => {
  assert.deepEqual(fuelLine('protein', TOTALS, fuelTargets(OWN, null)), { eaten: 120, target: 160, left: 40 });
  assert.equal(fuelLine('kcal', TOTALS, fuelTargets(OWN, null)).left, -100);
  assert.deepEqual(fuelLine('kcal', TOTALS, null), { eaten: 2600, target: null, left: null });
});

test('la semana marca los días con entreno, hoy y los que faltan', () => {
  const week = trainedWeek(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'], ['2026-12-21', '2026-12-23', '2026-12-23', '2026-12-18'], '2026-12-23');
  assert.deepEqual(week.map((d) => d.trained), [true, false, true, false]);
  assert.deepEqual(week.map((d) => d.today), [false, false, true, false]);
  assert.deepEqual(week.map((d) => d.future), [false, false, false, true]);
});

test('solo salen las progresiones listas para subir', () => {
  const list = [{ templateId: 'a', status: 'hold' }, { templateId: 'b', status: 'progress' }] as Progression[];
  assert.deepEqual(readyToProgress(list).map((p) => p.templateId), ['b']);
});
