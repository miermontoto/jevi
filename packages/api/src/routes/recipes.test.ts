// recetas contra la api entera y un foods.sqlite de juguete: nutrientes por ración calculados de la foto de cada
// ingrediente, peso cocinado, la receta como alimento (ficha, búsqueda y registro por raciones), reemplazo sin tocar
// lo registrado, ingredientes que no valen, tope por titular y aislamiento entre titulares
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { MEAL_LIBRARY_LIMITS, type DayLogResponse, type FoodDetail, type FoodSearchResponse, type Recipe, type RecipesResponse } from '@jevi/contracts';
import app from '../app.js';
import { createRecipe } from '../queries/recipes.js';
import { testUser } from '../testing/hevy-env.js';
import { FIXTURE_FOODS, nutritionTestEnv } from '../testing/nutrition-env.js';
import { SESSION_COOKIE } from '../constants.js';

const { cleanup } = nutritionTestEnv('jevi-recipes-routes-');
after(cleanup);

const DAY = '2026-12-18';
const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const get = (token: string, path: string) => app.request(path, { headers: cookie(token) });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });
const close = (actual: number | null | undefined, expected: number) => assert.ok(actual != null && Math.abs(actual - expected) < 1e-6, `${actual} ≠ ${expected}`);

// pollo 121 kcal/100 g, plátano 90,5
const STEW = { name: 'Pollo con plátano', servings: 2, items: [{ ref: FIXTURE_FOODS.chicken, grams: 300 }, { ref: FIXTURE_FOODS.banana, grams: 100 }] };
const STEW_KCAL = 3 * 121 + 90.5;

test('una receta reparte la foto de sus ingredientes por ración y se registra como un alimento más', async () => {
  const { token } = testUser('recipes-owner');
  const res = await send(token, 'POST', '/api/recipes', STEW);
  assert.equal(res.status, 201);
  const recipe = (await res.json()) as Recipe;
  assert.equal(recipe.ref, `recipe:${recipe.id}`);
  assert.deepEqual(
    recipe.items.map((item) => [item.ref, item.source, item.grams]),
    [
      [FIXTURE_FOODS.chicken, 'ciqual', 300],
      [FIXTURE_FOODS.banana, 'ciqual', 100],
    ],
  );
  assert.equal(recipe.cookedWeightG, null);
  assert.equal(recipe.weightG, 400);
  assert.equal(recipe.servingG, 200);
  close(recipe.totals.kcal, STEW_KCAL);
  close(recipe.perServing.kcal, STEW_KCAL / 2);
  close(recipe.per100.kcal, STEW_KCAL / 4);
  close(recipe.totals.fiber, 2.7);

  assert.deepEqual(((await (await get(token, '/api/recipes')).json()) as RecipesResponse).recipes.map((r) => r.id), [recipe.id]);
  assert.deepEqual(await (await get(token, `/api/recipes/${recipe.id}`)).json(), recipe);

  const detail = (await (await get(token, `/api/foods/item?ref=${recipe.ref}`)).json()) as FoodDetail;
  assert.deepEqual([detail.source, detail.name, detail.servingG, detail.portions], ['recipe', STEW.name, 200, []]);
  const search = (await (await get(token, '/api/foods/search?q=pollo')).json()) as FoodSearchResponse;
  assert.equal(search.results[0]?.ref, recipe.ref, 'las recetas van antes que los alimentos de referencia');

  const logged = await send(token, 'POST', '/api/meals', { localDate: DAY, slot: 'dinner', items: [{ ref: recipe.ref, grams: recipe.servingG, basis: 'portion' }] });
  assert.equal(logged.status, 201);
  const item = ((await logged.json()) as DayLogResponse).meals[0]?.items[0];
  assert.deepEqual([item?.ref, item?.source, item?.name, item?.basis], [recipe.ref, 'recipe', STEW.name, 'portion']);
  close(item?.nutrients.kcal, STEW_KCAL / 2);
});

test('reemplazarla con su peso cocinado cambia la ración pero no lo ya registrado; borrarla tampoco', async () => {
  const { token } = testUser('recipes-replace');
  const recipe = (await (await send(token, 'POST', '/api/recipes', STEW)).json()) as Recipe;
  await send(token, 'POST', '/api/meals', { localDate: DAY, slot: 'lunch', items: [{ ref: recipe.ref, grams: 100, basis: 'grams' }] });

  const res = await send(token, 'PUT', `/api/recipes/${recipe.id}`, { ...STEW, servings: 4, cookedWeightG: 800, items: [{ ref: FIXTURE_FOODS.chicken, grams: 300 }] });
  assert.equal(res.status, 200);
  const replaced = (await res.json()) as Recipe;
  assert.deepEqual([replaced.id, replaced.items.length, replaced.weightG, replaced.servingG], [recipe.id, 1, 800, 200]);
  close(replaced.per100.kcal, (3 * 121) / 8);

  const before = (await (await get(token, `/api/days/${DAY}`)).json()) as DayLogResponse;
  close(before.totals.kcal, STEW_KCAL / 4);
  assert.equal((await send(token, 'DELETE', `/api/recipes/${recipe.id}`)).status, 204);
  assert.equal((await get(token, `/api/recipes/${recipe.id}`)).status, 404);
  assert.equal((await get(token, `/api/foods/item?ref=${recipe.ref}`)).status, 404);
  assert.deepEqual(await (await get(token, `/api/days/${DAY}`)).json(), before, 'lo registrado guarda su foto');
});

test('una receta no lleva otra receta ni alimentos que no existen, y valida raciones y líneas', async () => {
  const { token } = testUser('recipes-invalid');
  const recipe = (await (await send(token, 'POST', '/api/recipes', STEW)).json()) as Recipe;
  const nested = await send(token, 'POST', '/api/recipes', { ...STEW, items: [{ ref: recipe.ref, grams: 100 }] });
  assert.deepEqual([nested.status, await nested.json()], [422, { error: 'unknown_food' }]);
  assert.equal((await send(token, 'POST', '/api/recipes', { ...STEW, items: [{ ref: 'ciqual:99999', grams: 100 }] })).status, 422);
  const tiny = [{ ...STEW, servings: 1e-305 }, { ...STEW, servings: 0.05 }, { ...STEW, cookedWeightG: 5e-324 }, { ...STEW, items: [{ ref: FIXTURE_FOODS.chicken, grams: 0.5 }] }];
  for (const body of [{ ...STEW, servings: 0 }, { ...STEW, items: [] }, { ...STEW, name: ' ' }, { ...STEW, cookedWeightG: -1 }, { ...STEW, extra: 1 }, ...tiny]) {
    assert.equal((await send(token, 'POST', '/api/recipes', body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await send(token, 'PUT', '/api/recipes/0', STEW)).status, 400);
});

test('un por 100 g imposible no se guarda, y una receta rota de antes no llega a lo registrado', async () => {
  const { userId, token } = testUser('recipes-finite');
  // 500 g de pollo en 1 g cocinado: más de 60 000 kcal por 100 g
  const dense = await send(token, 'POST', '/api/recipes', { ...STEW, cookedWeightG: 1, items: [{ ref: FIXTURE_FOODS.chicken, grams: 500 }] });
  assert.deepEqual([dense.status, await dense.json()], [422, { error: 'too_much_energy' }]);
  // guardada sin pasar por la validación: proteína sin energía y un peso denormal dan una proteína infinita
  const item = { foodRef: FIXTURE_FOODS.chicken, source: 'ciqual' as const, name: 'proteína', brand: null, grams: 10, nutrients: { kcal: 0, protein: 10, carbs: 0, fat: 0, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null } };
  const broken = createRecipe(userId, { name: 'Rota', servings: 1, cookedWeightG: 5e-324 }, [item]);
  const logged = await send(token, 'POST', '/api/meals', { localDate: DAY, slot: 'lunch', items: [{ ref: `recipe:${broken}`, grams: 100, basis: 'grams' }] });
  assert.deepEqual([logged.status, await logged.json()], [422, { error: 'too_much_energy' }]);
  assert.deepEqual(((await (await get(token, `/api/days/${DAY}`)).json()) as DayLogResponse).meals, []);
});

test('el tope de recetas por titular devuelve library_full', async () => {
  const { userId, token } = testUser('recipes-full');
  const item = { foodRef: FIXTURE_FOODS.chicken, source: 'ciqual', name: 'Pollo', brand: null, grams: 100, nutrients: { kcal: 121, protein: 23, carbs: 0, fat: 3, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null } } as const;
  Array.from({ length: MEAL_LIBRARY_LIMITS.recipes }, (_, i) => createRecipe(userId, { name: `Receta ${i}`, servings: 1, cookedWeightG: null }, [item]));
  const res = await send(token, 'POST', '/api/recipes', STEW);
  assert.deepEqual([res.status, await res.json()], [409, { error: 'library_full' }]);
});

test('las recetas de otro titular no se ven, no se tocan y no se registran', async () => {
  const owner = testUser('recipes-isolation-owner');
  const other = testUser('recipes-isolation-other');
  const recipe = (await (await send(owner.token, 'POST', '/api/recipes', STEW)).json()) as Recipe;
  assert.deepEqual(((await (await get(other.token, '/api/recipes')).json()) as RecipesResponse).recipes, []);
  assert.equal((await get(other.token, `/api/recipes/${recipe.id}`)).status, 404);
  assert.equal((await send(other.token, 'PUT', `/api/recipes/${recipe.id}`, STEW)).status, 404);
  assert.equal((await send(other.token, 'DELETE', `/api/recipes/${recipe.id}`)).status, 404);
  assert.equal((await get(other.token, `/api/foods/item?ref=${recipe.ref}`)).status, 404);
  const logged = await send(other.token, 'POST', '/api/meals', { localDate: DAY, slot: 'lunch', items: [{ ref: recipe.ref, grams: 100, basis: 'grams' }] });
  assert.equal(logged.status, 422);
  assert.ok(!((await (await get(other.token, '/api/foods/search?q=platano')).json()) as FoodSearchResponse).results.some((hit) => hit.source === 'recipe'));
  assert.equal((await get(owner.token, `/api/recipes/${recipe.id}`)).status, 200);
});
