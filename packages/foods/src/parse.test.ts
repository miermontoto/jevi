import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { MEAL_TEXT_MAX_CHARS } from '@jevi/contracts';
import { MEAL_TEXT_MAX_SEGMENTS, parseMealText, segmentGrams, type MealTextSegment, type PortionLike } from './parse.js';

const brief = (text: string) => parseMealText(text).map(({ food, amount, unit }) => [food, amount, unit]);
const one = (text: string): Omit<MealTextSegment, 'text'> => {
  const [segment] = parseMealText(text);
  assert.ok(segment);
  const { text: _, ...rest } = segment;
  return rest;
};

test('separa los alimentos por comas, puntos, líneas, «+» y conjunciones, sin romper decimales ni «y medio»', () => {
  assert.deepEqual(brief('200 g arroz, 2 huevos, un yogur'), [['arroz', 200, 'g'], ['huevos', 2, null], ['yogur', 1, null]]);
  assert.deepEqual(brief('pollo y patatas\ncafé con leche; tostada + aceite'), [
    ['pollo', null, null], ['patatas', null, null], ['café con leche', null, null], ['tostada', null, null], ['aceite', null, null],
  ]);
  assert.deepEqual(brief('1,5 kg de patatas e 1.5 l de leche'), [['patatas', 1.5, 'kg'], ['leche', 1.5, 'l']]);
  assert.deepEqual(brief('dos y medio plátanos and eggs'), [['plátanos', 2.5, null], ['eggs', null, null]]);
  assert.deepEqual(brief('rice and beans. Toast'), [['rice', null, null], ['beans', null, null], ['Toast', null, null]]);
  assert.deepEqual(brief(' ,, ;\n '), []);
  assert.equal(parseMealText(Array(50).fill('huevo').join(', ')).length, MEAL_TEXT_MAX_SEGMENTS);
});

test('cantidades: dígitos, fracciones, mixtos, palabras que se multiplican o suman', () => {
  assert.deepEqual(one('1/2 aguacate'), { food: 'aguacate', amount: 0.5, unit: null });
  assert.deepEqual(one('½ aguacate'), { food: 'aguacate', amount: 0.5, unit: null });
  assert.deepEqual(one('1 1/2 tazas de leche'), { food: 'leche', amount: 1.5, unit: 'cup' });
  assert.deepEqual(one('media docena de huevos'), { food: 'huevos', amount: 6, unit: null });
  assert.deepEqual(one('un cuarto de kilo de ternera'), { food: 'ternera', amount: 0.25, unit: 'kg' });
  assert.deepEqual(one('un kilo y medio de patatas'), { food: 'patatas', amount: 1.5, unit: 'kg' });
  assert.deepEqual(one('one and a half cups of rice'), { food: 'rice', amount: 1.5, unit: 'cup' });
  assert.deepEqual(one('half an avocado'), { food: 'avocado', amount: 0.5, unit: null });
  assert.deepEqual(one('a dozen eggs'), { food: 'eggs', amount: 12, unit: null });
  assert.deepEqual(one('tres huevos'), { food: 'huevos', amount: 3, unit: null });
  assert.deepEqual(one('una manzana'), { food: 'manzana', amount: 1, unit: null });
});

test('unidades pegadas, detrás, con «de/of», piezas, multiplicadores y gramos sin unidad', () => {
  assert.deepEqual(one('200g pechuga de pollo'), { food: 'pechuga de pollo', amount: 200, unit: 'g' });
  assert.deepEqual(one('arroz 80 gr'), { food: 'arroz', amount: 80, unit: 'g' });
  assert.deepEqual(one('arroz 200'), { food: 'arroz', amount: 200, unit: 'g' });
  assert.deepEqual(one('huevos x2'), { food: 'huevos', amount: 2, unit: null });
  assert.deepEqual(one('2x tostada'), { food: 'tostada', amount: 2, unit: null });
  assert.deepEqual(one('3 piezas de fruta'), { food: 'fruta', amount: 3, unit: null });
  assert.deepEqual(one('2 cucharadas de aceite de oliva'), { food: 'aceite de oliva', amount: 2, unit: 'tbsp' });
  assert.deepEqual(one('1 cdta azúcar'), { food: 'azúcar', amount: 1, unit: 'tsp' });
  assert.deepEqual(one('un vaso de leche'), { food: 'leche', amount: 1, unit: 'glass' });
  assert.deepEqual(one('250 ml leche'), { food: 'leche', amount: 250, unit: 'ml' });
  assert.deepEqual(one('2 lonchas de jamón york'), { food: 'jamón york', amount: 2, unit: 'slice' });
  assert.deepEqual(one('a slice of bread'), { food: 'bread', amount: 1, unit: 'slice' });
  assert.deepEqual(one('6 oz steak'), { food: 'steak', amount: 6, unit: 'oz' });
  assert.deepEqual(one('1 lata de atún (80 g)'), { food: 'atún', amount: 1, unit: 'can' });
  assert.deepEqual(one('un puñado de almendras'), { food: 'almendras', amount: 1, unit: 'handful' });
  assert.deepEqual(one('1 scoop whey'), { food: 'whey', amount: 1, unit: 'scoop' });
  assert.deepEqual(one('una ración de lentejas'), { food: 'lentejas', amount: 1, unit: 'serving' });
  assert.deepEqual(one('cerveza'), { food: 'cerveza', amount: null, unit: null });
  assert.deepEqual(one('100'), { food: '', amount: 100, unit: 'g' });
});

test('una cantidad imposible (0, infinita) no cuenta, ni su unidad', () => {
  const huge = `${'9'.repeat(400)} g de arroz`;
  assert.equal(Number('9'.repeat(400)), Infinity);
  assert.deepEqual([brief('0 g de arroz'), brief('0 huevos'), brief(huge), brief('0 x2 yogur')], [
    [['arroz', null, null]],
    [['huevos', null, null]],
    [['arroz', null, null]],
    [['yogur', null, null]],
  ]);
  assert.deepEqual(brief('0,5 kg de patatas'), [['patatas', 0.5, 'kg']], 'un decimal sigue valiendo');
});

const AVOCADO: PortionLike[] = [{ labelEs: '1/2 aguacate (sin hueso ni piel)', labelEn: '1/2 avocado (pitted, peeled)', grams: 70 }];
const BREAD: PortionLike[] = [{ labelEs: '1 trozo de barra', labelEn: '1 piece of baguette', grams: 50 }, { labelEs: '1 rebanada', labelEn: '1 slice', grams: 25 }];
const OIL: PortionLike[] = [{ labelEs: '1 cucharada', labelEn: '1 tablespoon', grams: 10 }];
const NUTS: PortionLike[] = [{ labelEs: '1 puñado (30 g)', labelEn: '1 handful (30 g)', grams: 30 }];

test('gramos: unidades de masa y volumen, raciones con su palabra, la de una unidad y las genéricas', () => {
  assert.deepEqual(segmentGrams({ amount: 200, unit: 'g' }, BREAD, null), { grams: 200, basis: 'grams' });
  assert.deepEqual(segmentGrams({ amount: 0.25, unit: 'kg' }, [], null), { grams: 250, basis: 'grams' });
  assert.deepEqual(segmentGrams({ amount: 1.5, unit: 'l' }, [], null), { grams: 1500, basis: 'grams' });
  assert.deepEqual(segmentGrams({ amount: 6, unit: 'oz' }, [], null), { grams: 170.1, basis: 'grams' });
  // la etiqueta trae media unidad: una entera son 140 g
  assert.deepEqual(segmentGrams({ amount: 1, unit: null }, AVOCADO, null), { grams: 140, basis: 'portion' });
  assert.deepEqual(segmentGrams({ amount: 0.5, unit: null }, AVOCADO, null), { grams: 70, basis: 'portion' });
  assert.deepEqual(segmentGrams({ amount: null, unit: null }, BREAD, null), { grams: 50, basis: 'portion' });
  assert.deepEqual(segmentGrams({ amount: 2, unit: 'slice' }, BREAD, null), { grams: 50, basis: 'portion' });
  assert.deepEqual(segmentGrams({ amount: 2, unit: 'tbsp' }, OIL, null), { grams: 20, basis: 'portion' });
  assert.deepEqual(segmentGrams({ amount: 2, unit: 'tbsp' }, [], null), { grams: 30, basis: 'portion' });
  assert.deepEqual(segmentGrams({ amount: 1, unit: 'handful' }, NUTS, null), { grams: 30, basis: 'portion' });
  // la ración propia (envase, receta) manda sobre la primera ración
  assert.deepEqual(segmentGrams({ amount: 2, unit: null }, BREAD, 40), { grams: 80, basis: 'portion' });
  assert.deepEqual(segmentGrams({ amount: 1, unit: 'serving' }, [], 350), { grams: 350, basis: 'portion' });
  assert.equal(segmentGrams({ amount: 2, unit: null }, [], null), null);
  assert.equal(segmentGrams({ amount: 1, unit: 'can' }, [], null), null);
  assert.equal(segmentGrams({ amount: 1, unit: 'slice' }, OIL, null), null);
});

test('cantidad detrás que pesa cada unidad, «y medio» detrás y docenas que no son gramos', () => {
  assert.deepEqual(one('1 yogur de 125 g'), { food: 'yogur', amount: 125, unit: 'g' });
  assert.deepEqual(one('2 yogures griegos de 125g'), { food: 'yogures griegos', amount: 250, unit: 'g' });
  assert.deepEqual(one('aguacate y medio'), { food: 'aguacate', amount: 1.5, unit: null });
  assert.deepEqual(one('dos docenas de huevos'), { food: 'huevos', amount: 24, unit: null });
  assert.deepEqual(one('2 x 100 g de pollo'), { food: 'pollo', amount: 200, unit: 'g' });
  assert.deepEqual(one('coca cola zero 33 cl'), { food: 'coca cola zero', amount: 33, unit: 'cl' });
  assert.deepEqual(one('pollo a la plancha'), { food: 'pollo a la plancha', amount: null, unit: null });
  assert.deepEqual(one('tortilla de 2 huevos'), { food: 'tortilla de 2 huevos', amount: null, unit: null });
  assert.deepEqual(segmentGrams({ amount: 12, unit: null }, NUTS, null), null);
});

// el regex de corte retrocedía en cada tramo largo de espacios sin conjunción: 200 KiB tardaban casi un minuto
const BIG = 200 * 1024;
const FAST_MS = 50;
const timed = (text: string) => {
  const start = performance.now();
  const segments = parseMealText(text);
  return { segments, ms: performance.now() - start };
};

test('un texto enorme o retorcido se corta y se parte en tiempo lineal', { timeout: 5_000 }, () => {
  const spaces = timed(' '.repeat(BIG));
  assert.deepEqual(spaces.segments, []);
  assert.ok(spaces.ms < FAST_MS, `200 KiB de espacios en ${spaces.ms} ms`);
  const chain = timed(`huevo ${'y '.repeat(BIG / 2)}pan`);
  assert.deepEqual(chain.segments.map((segment) => segment.food), ['huevo'], 'los «y» sueltos no nombran nada y el resto pasa del tope');
  assert.ok(chain.ms < FAST_MS, `una cadena de «y» en ${chain.ms} ms`);
  const numbers = timed(`arroz ${'1 '.repeat(BIG / 2)}`);
  assert.ok(numbers.ms < FAST_MS, `una cadena de números en ${numbers.ms} ms`);
  assert.deepEqual(brief(`2 huevos${' \t'.repeat(MEAL_TEXT_MAX_CHARS / 4)}y pan`), [['huevos', 2, null], ['pan', null, null]], 'los espacios se colapsan antes de partir');
  assert.deepEqual(brief(`${'x'.repeat(MEAL_TEXT_MAX_CHARS)} y pan`).length, 1, 'lo que pasa del tope se ignora');
});
