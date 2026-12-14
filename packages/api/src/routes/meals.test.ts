// registro del día contra la api entera y un foods.sqlite de juguete: comidas con líneas de alimento (foto escalada
// a los gramos) y manuales, totales con opcionales desconocidos, estado del día (sin registrar, parcial, completo),
// tope de energía por línea, corrección de gramos, borrado y aislamiento entre titulares
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { DayLogResponse, MealItemView, UserFood } from '@jevi/contracts';
import app from '../app.js';
import { testUser } from '../testing/hevy-env.js';
import { FIXTURE_FOODS, nutritionTestEnv } from '../testing/nutrition-env.js';
import { SESSION_COOKIE } from '../constants.js';

const { cleanup } = nutritionTestEnv('jevi-meals-routes-');
after(cleanup);

const DAY = '2026-12-18';
const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });
const day = async (token: string, date = DAY) => (await app.request(`/api/days/${date}`, { headers: cookie(token) })).json() as Promise<DayLogResponse>;
const close = (actual: number | null, expected: number) => assert.ok(actual !== null && Math.abs(actual - expected) < 1e-6, `${actual} ≠ ${expected}`);

const manual = (name: string, kcal: number, protein = 0, carbs = 0, fat = 0) => ({
  name,
  nutrients: { kcal, protein, carbs, fat, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null },
});

test('una comida guarda la foto de cada línea y el día suma; sin declarar, el estado sale de lo registrado', async () => {
  const { token } = testUser('meals-sub');
  assert.deepEqual(await day(token), { date: DAY, status: 'unlogged', totals: { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null }, meals: [] });

  const res = await send(token, 'POST', '/api/meals', {
    localDate: DAY,
    slot: 'lunch',
    items: [
      { ref: FIXTURE_FOODS.chicken, grams: 200, basis: 'grams' },
      { ref: FIXTURE_FOODS.banana, grams: 120, basis: 'portion' },
      manual('Café con leche', 60, 3, 5, 3),
    ],
  });
  assert.equal(res.status, 201);
  const log = (await res.json()) as DayLogResponse;
  assert.equal(log.status, 'partial');
  const [lunch] = log.meals;
  assert.equal(lunch?.slot, 'lunch');
  assert.deepEqual(
    lunch?.items.map((item) => [item.source, item.name, item.grams, item.basis]),
    [
      ['ciqual', 'Chicken breast, raw', 200, 'grams'],
      ['ciqual', 'Banana, pulp, raw', 120, 'portion'],
      ['manual', 'Café con leche', null, 'manual'],
    ],
  );
  close(lunch!.items[0]!.nutrients.kcal, 242);
  close(log.totals.kcal, 242 + 108.6 + 60);
  close(log.totals.fiber, 3.24);
  assert.equal(log.totals.salt, null, 'nadie da sal: desconocida, no cero');

  const full = (await (await send(token, 'PUT', `/api/days/${DAY}/completeness`, { completeness: 'complete' })).json()) as DayLogResponse;
  assert.equal(full.status, 'complete');
  assert.equal((await day(token, '2026-12-17')).status, 'unlogged');
  assert.equal((await send(token, 'PUT', `/api/days/${DAY}/completeness`, { completeness: 'done' })).status, 400);
});

test('la ficha que se registra es la del idioma del titular y la de su alimento propio', async () => {
  const { token } = testUser('meals-es');
  await send(token, 'PATCH', '/api/me', { locale: 'es' });
  const own = (await (await send(token, 'POST', '/api/foods/mine', { name: 'Tortilla de la abuela', per100: manual('', 180, 7, 10, 12).nutrients })).json()) as UserFood;
  const log = (await (
    await send(token, 'POST', '/api/meals', {
      localDate: DAY,
      slot: 'dinner',
      items: [
        { ref: FIXTURE_FOODS.banana, grams: 100, basis: 'grams' },
        { ref: own.ref, grams: 250, basis: 'grams' },
      ],
    })
  ).json()) as DayLogResponse;
  assert.deepEqual(
    log.meals[0]?.items.map((item) => [item.ref, item.name]),
    [
      [FIXTURE_FOODS.banana, 'Plátano'],
      [own.ref, 'Tortilla de la abuela'],
    ],
  );
  close(log.totals.kcal, 90.5 + 450);
});

test('rechaza alimentos ajenos o inexistentes, líneas de más de 3000 kcal y cuerpos inválidos', async () => {
  const owner = testUser('meals-owner');
  const other = testUser('meals-intruder');
  const own = (await (await send(owner.token, 'POST', '/api/foods/mine', { name: 'Secreto', per100: manual('', 100).nutrients })).json()) as UserFood;
  const post = (token: string, items: unknown[], extra = {}) => send(token, 'POST', '/api/meals', { localDate: DAY, slot: 'snack', items, ...extra });

  assert.equal((await post(other.token, [{ ref: own.ref, grams: 100, basis: 'grams' }])).status, 422);
  assert.equal((await post(owner.token, [{ ref: 'ciqual:1', grams: 100, basis: 'grams' }])).status, 422);
  assert.equal((await post(owner.token, [{ ref: FIXTURE_FOODS.banana, grams: 4000, basis: 'grams' }])).status, 422, '4 kg de plátano pasan de 3000 kcal');
  assert.equal((await post(owner.token, [manual('Atracón', 3500)])).status, 422);
  assert.equal((await post(owner.token, [])).status, 400);
  assert.equal((await post(owner.token, [{ ref: FIXTURE_FOODS.banana, grams: 0, basis: 'grams' }])).status, 400);
  assert.equal((await post(owner.token, [{ ref: FIXTURE_FOODS.banana, grams: 10, basis: 'manual' }])).status, 400);
  assert.equal((await post(owner.token, [manual('x', 10)], { slot: 'brunch' })).status, 400);
  assert.equal((await post(owner.token, [manual('x', 10)], { localDate: '2026-02-30' })).status, 400);
  assert.equal((await day(owner.token)).status, 'unlogged', 'nada a medias');
});

test('corregir gramos escala la foto; borrar la última línea borra la comida; nada de eso sobre lo ajeno', async () => {
  const { token } = testUser('meals-edit');
  const other = testUser('meals-edit-other');
  const log = (await (
    await send(token, 'POST', '/api/meals', {
      localDate: DAY,
      slot: 'breakfast',
      items: [{ ref: FIXTURE_FOODS.banana, grams: 100, basis: 'grams' }, manual('Zumo', 90)],
    })
  ).json()) as DayLogResponse;
  const [banana, juice] = log.meals[0]!.items;

  assert.equal((await send(other.token, 'PATCH', `/api/meal-items/${banana!.id}`, { grams: 50 })).status, 404);
  assert.equal((await send(other.token, 'DELETE', `/api/meal-items/${banana!.id}`)).status, 404);
  assert.equal((await send(token, 'PATCH', `/api/meal-items/${juice!.id}`, { grams: 50 })).status, 404, 'una manual no tiene gramos');

  const edited = (await (await send(token, 'PATCH', `/api/meal-items/${banana!.id}`, { grams: 150 })).json()) as MealItemView;
  close(edited.nutrients.kcal, 135.75);
  close(edited.nutrients.fiber, 4.05);
  close((await day(token)).totals.kcal, 135.75 + 90);
  // 5 kg de plátano pasan de MAX_ITEM_KCAL: la línea se queda como estaba
  const heavy = await send(token, 'PATCH', `/api/meal-items/${banana!.id}`, { grams: 5000 });
  assert.deepEqual([heavy.status, await heavy.json()], [422, { error: 'too_much_energy' }]);
  close((await day(token)).totals.kcal, 135.75 + 90);

  assert.equal((await send(token, 'DELETE', `/api/meal-items/${banana!.id}`)).status, 204);
  assert.equal((await day(token)).meals[0]?.items.length, 1);
  assert.equal((await send(token, 'DELETE', `/api/meal-items/${juice!.id}`)).status, 204);
  assert.deepEqual((await day(token)).meals, []);
  assert.equal((await day(other.token)).status, 'unlogged');
});
