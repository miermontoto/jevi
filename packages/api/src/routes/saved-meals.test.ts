// comidas guardadas contra la api entera: copia de lo registrado un día en un momento (con su foto), registrarla de un
// toque en otro día y momento, orden por uso, la foto no sigue a un alimento editado, tope por titular y aislamiento
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { MEAL_LIBRARY_LIMITS, type DayLogResponse, type SavedMeal, type SavedMealsResponse, type UserFood } from '@jevi/contracts';
import app from '../app.js';
import { createSavedMeal } from '../queries/saved-meals.js';
import { testUser } from '../testing/hevy-env.js';
import { FIXTURE_FOODS, nutritionTestEnv } from '../testing/nutrition-env.js';
import { MAX_MEAL_ITEMS, SESSION_COOKIE } from '../constants.js';

const { cleanup } = nutritionTestEnv('jevi-saved-meals-routes-');
after(cleanup);

const DAY = '2026-12-18';
const NEXT_DAY = '2026-12-19';
const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const get = (token: string, path: string) => app.request(path, { headers: cookie(token) });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });
const nutrients = (kcal: number) => ({ kcal, protein: 0, carbs: 0, fat: 0, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null });
const list = async (token: string) => ((await (await get(token, '/api/saved-meals')).json()) as SavedMealsResponse).meals;

async function logBreakfast(token: string) {
  const food = (await (await send(token, 'POST', '/api/foods/mine', { name: 'Tostada con tomate', per100: nutrients(200), servingG: 80 })).json()) as UserFood;
  await send(token, 'POST', '/api/meals', { localDate: DAY, slot: 'breakfast', items: [{ ref: FIXTURE_FOODS.banana, grams: 120, basis: 'portion' }, { ref: food.ref, grams: 80, basis: 'portion' }] });
  await send(token, 'POST', '/api/meals', { localDate: DAY, slot: 'breakfast', items: [{ name: 'Café con leche', nutrients: nutrients(60) }] });
  await send(token, 'POST', '/api/meals', { localDate: DAY, slot: 'lunch', items: [{ ref: FIXTURE_FOODS.chicken, grams: 200, basis: 'grams' }] });
  return food;
}

test('guardar copia las líneas del día en ese momento y registrarla las repite en otro día y momento', async () => {
  const { token } = testUser('saved-owner');
  const food = await logBreakfast(token);
  const res = await send(token, 'POST', '/api/saved-meals', { name: 'Desayuno de siempre', localDate: DAY, slot: 'breakfast' });
  assert.equal(res.status, 201);
  const saved = (await res.json()) as SavedMeal;
  assert.deepEqual(
    saved.items.map((item) => [item.source, item.name, item.grams, item.basis]),
    [
      ['ciqual', 'Banana, pulp, raw', 120, 'portion'],
      ['user', 'Tostada con tomate', 80, 'portion'],
      ['manual', 'Café con leche', null, 'manual'],
    ],
  );
  assert.equal(saved.slot, 'breakfast');
  assert.equal(saved.lastUsedAt, null);
  assert.ok(Math.abs(saved.totals.kcal - (108.6 + 160 + 60)) < 1e-6);

  // la foto no sigue al alimento editado
  assert.equal((await send(token, 'PUT', `/api/foods/mine/${food.id}`, { name: 'Tostada con tomate', per100: nutrients(400), servingG: 80 })).status, 200);
  const logged = await send(token, 'POST', `/api/saved-meals/${saved.id}/log`, { localDate: NEXT_DAY, slot: 'snack' });
  assert.equal(logged.status, 201);
  const day = (await logged.json()) as DayLogResponse;
  assert.equal(day.date, NEXT_DAY);
  assert.deepEqual(
    day.meals.map((meal) => [meal.slot, meal.items.map((item) => [item.name, item.nutrients.kcal])]),
    [['snack', saved.items.map((item) => [item.name, item.nutrients.kcal])]],
  );
  const [used] = await list(token);
  assert.ok(used?.lastUsedAt, 'se apunta cuándo se usó');
});

test('las usadas hace menos van primero; borrar una no toca lo registrado', async () => {
  const { token } = testUser('saved-order');
  await logBreakfast(token);
  const first = (await (await send(token, 'POST', '/api/saved-meals', { name: 'Desayuno', localDate: DAY, slot: 'breakfast' })).json()) as SavedMeal;
  const second = (await (await send(token, 'POST', '/api/saved-meals', { name: 'Comida', localDate: DAY, slot: 'lunch' })).json()) as SavedMeal;
  assert.deepEqual((await list(token)).map((meal) => meal.id), [second.id, first.id]);
  await send(token, 'POST', `/api/saved-meals/${first.id}/log`, { localDate: NEXT_DAY, slot: 'breakfast' });
  assert.deepEqual((await list(token)).map((meal) => meal.id), [first.id, second.id]);

  assert.equal((await send(token, 'DELETE', `/api/saved-meals/${first.id}`)).status, 204);
  assert.deepEqual((await list(token)).map((meal) => meal.id), [second.id]);
  assert.equal(((await (await get(token, `/api/days/${NEXT_DAY}`)).json()) as DayLogResponse).meals.length, 1);
  assert.equal((await send(token, 'POST', `/api/saved-meals/${first.id}/log`, { localDate: NEXT_DAY, slot: 'lunch' })).status, 404);
});

test('sin nada registrado ese día en ese momento no hay qué guardar; el cuerpo se valida', async () => {
  const { token } = testUser('saved-invalid');
  await logBreakfast(token);
  assert.equal((await send(token, 'POST', '/api/saved-meals', { name: 'Cena', localDate: DAY, slot: 'dinner' })).status, 404);
  for (const body of [{ name: '', localDate: DAY, slot: 'lunch' }, { name: 'X', localDate: '2026-02-30', slot: 'lunch' }, { name: 'X', localDate: DAY, slot: 'brunch' }]) {
    assert.equal((await send(token, 'POST', '/api/saved-meals', body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await send(token, 'POST', '/api/saved-meals/1/log', { localDate: DAY })).status, 400);
});

test('un momento con más líneas de las que caben en una comida no se guarda a medias', async () => {
  const { token } = testUser('saved-too-many');
  const lines = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `Línea ${i}`, nutrients: nutrients(10) }));
  await send(token, 'POST', '/api/meals', { localDate: DAY, slot: 'dinner', items: lines(MAX_MEAL_ITEMS) });
  await send(token, 'POST', '/api/meals', { localDate: DAY, slot: 'dinner', items: lines(1) });
  const res = await send(token, 'POST', '/api/saved-meals', { name: 'Cena larga', localDate: DAY, slot: 'dinner' });
  assert.deepEqual([res.status, await res.json()], [422, { error: 'too_many_items' }]);
  assert.deepEqual(await list(token), []);
});

test('el tope de comidas guardadas por titular devuelve library_full', async () => {
  const { userId, token } = testUser('saved-full');
  await logBreakfast(token);
  const item = { foodRef: null, source: 'manual', name: 'Café', brand: null, grams: null, basis: 'manual', nutrients: nutrients(10) } as const;
  Array.from({ length: MEAL_LIBRARY_LIMITS.savedMeals }, (_, i) => createSavedMeal(userId, { name: `Comida ${i}`, slot: 'snack' }, [item]));
  const res = await send(token, 'POST', '/api/saved-meals', { name: 'Una más', localDate: DAY, slot: 'lunch' });
  assert.deepEqual([res.status, await res.json()], [409, { error: 'library_full' }]);
});

test('las comidas guardadas de otro titular no se ven, no se borran y no se registran', async () => {
  const owner = testUser('saved-isolation-owner');
  const other = testUser('saved-isolation-other');
  await logBreakfast(owner.token);
  const saved = (await (await send(owner.token, 'POST', '/api/saved-meals', { name: 'Desayuno', localDate: DAY, slot: 'breakfast' })).json()) as SavedMeal;
  assert.deepEqual(await list(other.token), []);
  assert.equal((await send(other.token, 'POST', `/api/saved-meals/${saved.id}/log`, { localDate: DAY, slot: 'lunch' })).status, 404);
  assert.equal((await send(other.token, 'DELETE', `/api/saved-meals/${saved.id}`)).status, 404);
  assert.equal((await send(other.token, 'POST', '/api/saved-meals', { name: 'Robo', localDate: DAY, slot: 'breakfast' })).status, 404, 'guarda solo lo suyo');
  assert.equal((await list(owner.token)).length, 1);
});
