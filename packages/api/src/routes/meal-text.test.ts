// texto de una comida contra la api entera y un foods.sqlite de juguete: el nombre exacto resuelve (alias revisado,
// alimento propio o receta) con sus gramos de la cantidad o de su ración; lo demás trae candidatas para elegir y nada
// se registra. un texto más largo que el tope se rechaza
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { MEAL_TEXT_MAX_CHARS } from '@jevi/foods/parse';
import type { DayLogResponse, MealTextResponse, Recipe, UserFood } from '@jevi/contracts';
import app from '../app.js';
import { testUser } from '../testing/hevy-env.js';
import { FIXTURE_FOODS, nutritionTestEnv } from '../testing/nutrition-env.js';
import { SESSION_COOKIE } from '../constants.js';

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

test('un texto vacío no trae líneas y uno más largo que el tope se rechaza', async () => {
  const { token } = testUser('meal-text-limits');
  assert.deepEqual(await parse(token, ' , y ; '), []);
  assert.equal((await send(token, 'POST', '/api/meals/parse', { text: 'a'.repeat(MEAL_TEXT_MAX_CHARS + 1) })).status, 400);
  assert.equal((await send(token, 'POST', '/api/meals/parse', { text: 1 })).status, 400);
  assert.equal((await send(token, 'POST', '/api/meals/parse', {})).status, 400);
});
