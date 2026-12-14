// texto de una comida contra la api entera y un foods.sqlite de juguete: el nombre exacto resuelve (alias revisado,
// alimento propio o receta) con sus gramos de la cantidad o de su ración; lo demás trae candidatas para elegir y nada
// se registra. un texto más largo que el tope se rechaza, y una biblioteca llena no lo frena
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { MEAL_LIBRARY_LIMITS, MEAL_TEXT_MAX_CHARS, type DayLogResponse, type MealTextResponse, type Recipe, type UserFood } from '@jevi/contracts';
import app from '../app.js';
import { closeDb, getSqlite } from '../db/connection.js';
import { createRecipe } from '../queries/recipes.js';
import { createUserFood } from '../queries/user-foods.js';
import { testUser } from '../testing/hevy-env.js';
import { FIXTURE_FOODS, nutritionTestEnv } from '../testing/nutrition-env.js';
import { MEAL_TEXT_LIMIT, SESSION_COOKIE } from '../constants.js';

const { cleanup } = nutritionTestEnv('jevi-meal-text-routes-');
after(cleanup);

const DAY = '2026-12-18';
const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });
const parse = async (token: string, text: string) => {
  const res = await send(token, 'POST', '/api/meals/parse', { text });
  assert.equal(res.status, 200);
  return ((await res.json()) as MealTextResponse).lines;
};
const brief = (lines: MealTextResponse['lines']) => lines.map((line) => [line.food, line.resolved, line.options[0]?.food.ref ?? null, line.options[0]?.grams ?? null, line.options[0]?.basis ?? null]);
const nutrients = (kcal: number) => ({ kcal, protein: 0, carbs: 0, fat: 0, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null });

test('el alias exacto resuelve con los gramos de la cantidad o de su ración; lo demás queda para elegir', async () => {
  const { token } = testUser('meal-text-aliases');
  const lines = await parse(token, '200 g de pechuga de pollo cruda, 2 plátanos y pollo\nun café');
  assert.deepEqual(brief(lines), [
    ['pechuga de pollo cruda', true, FIXTURE_FOODS.chicken, 200, 'grams'],
    ['plátanos', true, FIXTURE_FOODS.banana, 240, 'portion'],
    ['pollo', false, FIXTURE_FOODS.chicken, null, 'grams'],
    ['café', false, null, null, null],
  ]);
  assert.equal(lines[0]?.text, '200 g de pechuga de pollo cruda');
  const english = await parse(token, 'chicken');
  assert.deepEqual(english[0]?.options.map((option) => option.food.ref).sort(), [FIXTURE_FOODS.chicken, FIXTURE_FOODS.usdaChicken].sort(), 'las candidatas de la búsqueda, sin repetir');
  assert.deepEqual(((await (await app.request(`/api/days/${DAY}`, { headers: cookie(token) })).json()) as DayLogResponse).meals, [], 'nada se registra');
});

test('un alimento propio o una receta con ese nombre gana, con su ración propia', async () => {
  const { token } = testUser('meal-text-own');
  const own = (await (await send(token, 'POST', '/api/foods/mine', { name: 'Tortilla de patatas', per100: nutrients(190), servingG: 150 })).json()) as UserFood;
  const recipe = (await (await send(token, 'POST', '/api/recipes', { name: 'Lentejas de la abuela', servings: 4, items: [{ ref: FIXTURE_FOODS.chicken, grams: 800 }] })).json()) as Recipe;
  assert.deepEqual(brief(await parse(token, 'dos tortillas de patatas; media ración de lentejas de la abuela; 300 g lentejas de la abuela')), [
    ['tortillas de patatas', true, own.ref, 300, 'portion'],
    ['lentejas de la abuela', true, recipe.ref, 100, 'portion'],
    ['lentejas de la abuela', true, recipe.ref, 300, 'grams'],
  ]);
});

test('unos gramos que no se podrían registrar no dan la línea por resuelta', async () => {
  const { token } = testUser('meal-text-impossible');
  const huge = '1' + '0'.repeat(42);
  assert.deepEqual(brief(await parse(token, `10 kg de pechuga de pollo cruda; ${huge} g de pechuga de pollo cruda; 0 g de pechuga de pollo cruda; 5000 g de pechuga de pollo cruda`)), [
    ['pechuga de pollo cruda', false, FIXTURE_FOODS.chicken, null, 'grams'],
    ['pechuga de pollo cruda', false, FIXTURE_FOODS.chicken, null, 'grams'],
    ['pechuga de pollo cruda', false, FIXTURE_FOODS.chicken, null, 'grams'],
    ['pechuga de pollo cruda', true, FIXTURE_FOODS.chicken, 5000, 'grams'],
  ]);
});

test('un texto vacío no trae líneas y uno más largo que el tope se rechaza', async () => {
  const { token } = testUser('meal-text-limits');
  assert.deepEqual(await parse(token, ' , y ; '), []);
  assert.equal((await send(token, 'POST', '/api/meals/parse', { text: 'a'.repeat(MEAL_TEXT_MAX_CHARS + 1) })).status, 400);
  assert.equal((await send(token, 'POST', '/api/meals/parse', { text: 1 })).status, 400);
  assert.equal((await send(token, 'POST', '/api/meals/parse', {})).status, 400);
});

// 8 palabras en todos los nombres: con el like de antes cada línea recorría la biblioteca entera dos veces y cargaba
// los ingredientes de 50 recetas, y el nombre exacto quedaba detrás de los 50 primeros parecidos
const SHARED = 'pollo asado casero patatas pimientos cebolla ajo romero';
const LIBRARY_PARSE_MS = 250;

test('una biblioteca llena no frena el texto y el nombre exacto se encuentra entre mil parecidos', async () => {
  const { userId, token } = testUser('meal-text-library');
  Array.from({ length: MEAL_LIBRARY_LIMITS.userFoods - 1 }, (_, i) => createUserFood(userId, { name: `${i} ${SHARED}`, per100: nutrients(150) }));
  const items = Array.from({ length: MEAL_LIBRARY_LIMITS.recipeItems }, (_, i) => ({ foodRef: FIXTURE_FOODS.chicken, source: 'ciqual' as const, name: `${i}`, brand: null, grams: 10, nutrients: nutrients(20) }));
  Array.from({ length: MEAL_LIBRARY_LIMITS.recipes }, (_, i) => createRecipe(userId, { name: `${i} ${SHARED}`, servings: 2, cookedWeightG: null }, items));
  const exact = (await (await send(token, 'POST', '/api/foods/mine', { name: SHARED, per100: nutrients(150), servingG: 250 })).json()) as UserFood;

  const started = performance.now();
  const lines = await parse(token, Array(30).fill(SHARED).join('\n'));
  const elapsed = performance.now() - started;
  assert.equal(lines.length, 30);
  assert.ok(lines.every((line) => line.resolved && line.options[0]?.food.ref === exact.ref && line.options[0].grams === 250), 'el exacto, aunque 999 parecidos vayan antes');
  assert.ok(elapsed < LIBRARY_PARSE_MS, `30 líneas contra la biblioteca llena: ${Math.round(elapsed)} ms`);

  const full = await send(token, 'POST', '/api/foods/mine', { name: 'Uno más', per100: nutrients(100) });
  assert.equal(full.status, 409, 'el tope de alimentos propios');
  assert.deepEqual(await full.json(), { error: 'library_full' });
});

test('el texto tiene un tope de peticiones por titular', async () => {
  const { token } = testUser('meal-text-rate');
  const statuses = await Array.from({ length: MEAL_TEXT_LIMIT.max + 1 }).reduce<Promise<number[]>>(
    async (done) => [...(await done), (await send(token, 'POST', '/api/meals/parse', { text: 'arroz' })).status],
    Promise.resolve([]),
  );
  assert.deepEqual(statuses, [...Array(MEAL_TEXT_LIMIT.max).fill(200), 429]);
  assert.equal((await send(testUser('meal-text-rate-other').token, 'POST', '/api/meals/parse', { text: 'arroz' })).status, 200, 'el de otro titular no cuenta');
});

test('un alimento propio de antes de name_key se encuentra por su nombre exacto tras abrir la db', async () => {
  const { token } = testUser('meal-text-backfill');
  const own = (await (await send(token, 'POST', '/api/foods/mine', { name: 'Bizcocho de yogur', per100: nutrients(380), servingG: 60 })).json()) as UserFood;
  getSqlite().prepare('update user_food set name_key = null').run();
  assert.deepEqual(brief(await parse(token, 'bizcocho de yogur')), [['bizcocho de yogur', false, own.ref, 60, 'portion']], 'sin clave solo lo encuentra la búsqueda');
  closeDb();
  assert.deepEqual(brief(await parse(token, 'bizcocho de yogur')), [['bizcocho de yogur', true, own.ref, 60, 'portion']]);
});
