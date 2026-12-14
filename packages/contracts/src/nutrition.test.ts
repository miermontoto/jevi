// gtin, referencias, atwater-ue y sumas de nutrientes
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atwaterCheck, isLocalDate, normalizeGtin, parseFoodRef, recipeNutrition, scaleNutrients, sumNutrients, type Nutrients } from './index.js';

const n = (kcal: number, protein: number, carbs: number, fat: number, extra: Partial<Nutrients> = {}): Nutrients => ({
  kcal,
  protein,
  carbs,
  fat,
  fiber: null,
  sugars: null,
  satFat: null,
  salt: null,
  alcohol: null,
  ...extra,
});

test('normalizeGtin valida el dígito de control y pasa un upc-a a ean-13', () => {
  assert.equal(normalizeGtin('8480000160164'), '8480000160164');
  assert.equal(normalizeGtin(' 8480000160164 '), '8480000160164');
  assert.equal(normalizeGtin('8480000160165'), null);
  assert.equal(normalizeGtin('036000291452'), '0036000291452');
  assert.equal(normalizeGtin('96385074'), '96385074');
  assert.equal(normalizeGtin('12345'), null);
  assert.equal(normalizeGtin('84800001601a4'), null);
});

test('parseFoodRef solo admite fuentes conocidas e ids con su forma', () => {
  assert.deepEqual(parseFoodRef('ciqual:25601'), { source: 'ciqual', id: '25601' });
  assert.deepEqual(parseFoodRef('off:8480000160164'), { source: 'off', id: '8480000160164' });
  assert.deepEqual(parseFoodRef('recipe:7'), { source: 'recipe', id: '7' });
  assert.equal(parseFoodRef('off:036000291452'), null, 'un off sin normalizar no es una referencia');
  assert.equal(parseFoodRef('user:0'), null);
  assert.equal(parseFoodRef('bedca:1'), null);
  assert.equal(parseFoodRef('usda'), null);
  assert.equal(parseFoodRef('usda:1 or 1=1'), null);
});

test('atwaterCheck avisa por encima del 15 % y no por diferencias de redondeo', () => {
  assert.equal(atwaterCheck(n(165, 31, 0, 3.6)).warn, false);
  assert.equal(atwaterCheck(n(250, 31, 0, 3.6)).warn, true);
  assert.equal(atwaterCheck(n(20, 1, 2, 0.2)).warn, false, '5 kcal de diferencia en una verdura: sin aviso');
  assert.equal(atwaterCheck(n(43, 0.5, 3.6, 0, { alcohol: 3.9 })).warn, false, 'el alcohol cuenta a 7 kcal/g');
  assert.equal(atwaterCheck(n(0, 10, 10, 10)).warn, true);
});

test('scaleNutrients y sumNutrients conservan los opcionales desconocidos', () => {
  const half = scaleNutrients(n(200, 10, 20, 8, { fiber: 4 }), 0.5);
  assert.deepEqual([half.kcal, half.protein, half.fiber, half.salt], [100, 5, 2, null]);
  const total = sumNutrients([half, n(50, 1, 1, 1)]);
  assert.deepEqual([total.kcal, total.fiber, total.salt], [150, 2, null]);
  assert.deepEqual(sumNutrients([]).kcal, 0);
});

test('isLocalDate solo acepta días que existen', () => {
  assert.deepEqual(['2026-12-18', '2028-02-29', '2026-02-30', '2026-13-01', '2026-1-01', ''].map(isLocalDate), [true, true, false, false, false, false]);
});

test('recipeNutrition reparte el total por el peso cocinado (o la suma en crudo) y por ración', () => {
  const items = [
    { grams: 300, nutrients: n(1050, 21, 234, 3) },
    { grams: 200, nutrients: n(240, 46, 0, 5, { salt: 0.2 }) },
  ];
  const raw = recipeNutrition(items, 4, null);
  assert.equal(raw.weightG, 500);
  assert.equal(raw.servingG, 125);
  assert.deepEqual(raw.totals, n(1290, 67, 234, 8, { salt: 0.2 }));
  assert.equal(raw.per100.kcal, 258);
  assert.equal(raw.perServing.protein, 16.75);
  const cooked = recipeNutrition(items, 4, 1000);
  assert.equal(cooked.servingG, 250);
  assert.equal(cooked.per100.kcal, 129);
  assert.deepEqual(cooked.perServing, raw.perServing, 'pesar lo cocinado no cambia lo que trae una ración');
  assert.equal(recipeNutrition([], 1, null).per100.kcal, 0);
});
