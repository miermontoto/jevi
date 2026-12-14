// alimentos contra la api entera, un foods.sqlite de juguete y off falso: precedencia de búsqueda (propios >
// ciqual > usda > off ya registrado), fichas, alimentos propios por titular, y el código de barras (propio antes que
// off, caché positiva y negativa, user-agent sin datos personales, cupo global, tope por titular y pendientes)
import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import { eq } from 'drizzle-orm';
import type { BarcodeResponse, FoodDetail, FoodSearchResponse, UserFood, UserFoodInput } from '@jevi/contracts';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import { authSession, offPending, offProduct as offProductTable, offSeen } from '../db/schema.js';
import { drainOffLookups, offBudget } from '../services/off.js';
import { testUser } from '../testing/hevy-env.js';
import { FIXTURE_FOODS, nutritionTestEnv, offProduct } from '../testing/nutrition-env.js';
import { FOOD_SEARCH_LIMIT, OFF_BUDGET, SESSION_COOKIE, VERSION } from '../constants.js';

const { off, cleanup } = nutritionTestEnv('jevi-foods-routes-');
// reloj falso: cada test de código de barras empieza con el cupo global y el tope por titular en una ventana nueva
mock.timers.enable({ apis: ['Date'], now: Date.now() });
const nextWindow = () => mock.timers.tick(OFF_BUDGET.windowMs);
after(() => {
  mock.timers.reset();
  cleanup();
});

const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const get = (token: string, path: string) => app.request(path, { headers: cookie(token) });
const send = (token: string, method: string, path: string, body: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: JSON.stringify(body) });
const spanish = async (sub: string) => {
  const user = testUser(sub);
  await send(user.token, 'PATCH', '/api/me', { locale: 'es' });
  return user;
};
const search = async (token: string, q: string) => ((await (await get(token, `/api/foods/search?q=${encodeURIComponent(q)}`)).json()) as FoodSearchResponse).results;
const barcode = async (token: string, ean: string) => (await get(token, `/api/foods/barcode?ean=${ean}`)).json() as Promise<BarcodeResponse>;

const nutrients = (kcal: number, protein: number, carbs: number, fat: number) => ({ kcal, protein, carbs, fat, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null });
const homemade: UserFoodInput = { name: 'Pechuga de pollo casera', brand: null, ean: '8480000160164', servingG: 150, per100: nutrients(110, 23, 0, 2) };

test('búsqueda: propios, luego ciqual (alias es sin acentos) y luego usda; sin consulta, lo último registrado', async () => {
  const { token } = await spanish('search-sub');
  assert.equal((await send(token, 'POST', '/api/foods/mine', homemade)).status, 201);

  const chicken = await search(token, 'pechuga de pollo');
  assert.deepEqual(chicken.map((hit) => hit.source), ['user', 'ciqual']);
  assert.equal(chicken[1]?.name, 'Pechuga de pollo, cruda');
  assert.deepEqual((await search(token, 'chicken breast')).map((hit) => hit.ref), [FIXTURE_FOODS.chicken, FIXTURE_FOODS.usdaChicken]);
  assert.deepEqual((await search(token, 'PLATANOS')).map((hit) => hit.ref), [FIXTURE_FOODS.banana]);
  assert.deepEqual((await search(token, 'poulet')).map((hit) => hit.ref), [FIXTURE_FOODS.chicken]);

  assert.deepEqual(await search(token, ''), []);
  await send(token, 'POST', '/api/meals', { localDate: '2026-12-18', slot: 'lunch', items: [{ ref: FIXTURE_FOODS.banana, grams: 240, basis: 'portion' }] });
  const recent = await search(token, '');
  assert.deepEqual(recent.map((hit) => hit.ref), [FIXTURE_FOODS.banana]);
  assert.ok(Math.abs(recent[0]!.per100.kcal - 90.5) < 1e-9, 'el valor por 100 g sale de la línea registrada');
  assert.equal((await get(token, `/api/foods/search?q=${'x'.repeat(101)}`)).status, 400);
});

test('el inglés del titular muestra el alias en o el nombre de la fuente', async () => {
  const { token } = testUser('search-en');
  await send(token, 'PATCH', '/api/me', { locale: 'en' });
  const [hit] = await search(token, 'pollo');
  assert.equal(hit?.name, 'Chicken breast, raw');
});

test('ficha: raciones en el idioma del titular y aviso atwater-ue; la de un alimento propio solo para su titular', async () => {
  const owner = await spanish('item-owner');
  const other = testUser('item-other');
  const banana = (await (await get(owner.token, `/api/foods/item?ref=${FIXTURE_FOODS.banana}`)).json()) as FoodDetail;
  assert.deepEqual(banana.portions, [{ label: '1 plátano mediano', grams: 120 }]);
  assert.equal(banana.atwater.warn, false);

  const odd = (await (await send(owner.token, 'POST', '/api/foods/mine', { ...homemade, ean: null, per100: nutrients(300, 23, 0, 2) })).json()) as UserFood;
  const detail = (await (await get(owner.token, `/api/foods/item?ref=${odd.ref}`)).json()) as FoodDetail;
  assert.deepEqual([detail.atwater.warn, detail.servingG], [true, 150]);
  assert.equal((await get(other.token, `/api/foods/item?ref=${odd.ref}`)).status, 404);
  assert.equal((await send(other.token, 'PUT', `/api/foods/mine/${odd.id}`, homemade)).status, 404);
  assert.equal((await send(other.token, 'DELETE', `/api/foods/mine/${odd.id}`, {})).status, 404);
  assert.equal((await get(owner.token, '/api/foods/item?ref=ciqual:1')).status, 404);
  assert.equal((await get(owner.token, '/api/foods/item?ref=bedca:1')).status, 400);
});

test('alimentos propios: validación, ean normalizado y único por titular, y nada de escrituras en solo lectura', async () => {
  const { token } = testUser('mine-sub');
  const other = testUser('mine-other');
  assert.equal((await send(token, 'POST', '/api/foods/mine', { ...homemade, per100: nutrients(950, 0, 0, 100) })).status, 400);
  assert.equal((await send(token, 'POST', '/api/foods/mine', { ...homemade, ean: '8480000160165' })).status, 400);
  assert.equal((await send(token, 'POST', '/api/foods/mine', { ...homemade, extra: 1 })).status, 400);
  const created = (await (await send(token, 'POST', '/api/foods/mine', { ...homemade, ean: '036000291452' })).json()) as UserFood;
  assert.equal(created.ean, '0036000291452');
  assert.equal((await send(token, 'POST', '/api/foods/mine', { ...homemade, ean: '0036000291452' })).status, 409);
  assert.equal((await send(other.token, 'POST', '/api/foods/mine', { ...homemade, ean: '0036000291452' })).status, 201, 'el ean es único por titular');
  const renamed = (await (await send(token, 'PUT', `/api/foods/mine/${created.id}`, { ...created, id: undefined, ref: undefined, name: 'Otro' })).json()) as UserFood;
  assert.equal(renamed.name, 'Otro');
  assert.deepEqual(
    ((await (await get(token, '/api/foods/mine')).json()) as { foods: UserFood[] }).foods.map((food) => food.name),
    ['Otro'],
  );

  getDb().update(authSession).set({ readonly: true }).where(eq(authSession.token, token)).run();
  assert.equal((await send(token, 'POST', '/api/foods/mine', homemade)).status, 403);
  assert.equal((await send(token, 'DELETE', `/api/foods/mine/${created.id}`, {})).status, 403);
});

test('código de barras: el propio gana sin llamar a off; off se cachea (también el no encontrado) con un user-agent sin datos personales', async () => {
  nextWindow();
  const { token } = await spanish('barcode-sub');
  await send(token, 'POST', '/api/foods/mine', { ...homemade, ean: '5449000000996' });
  const own = await barcode(token, '5449000000996');
  assert.equal(own.status === 'found' && own.food.source, 'user');
  assert.equal(off.count('5449000000996'), 0);

  off.put('8410188012092', offProduct('Yogur griego natural', 120, 6, 4, 10, { 'saturated-fat_100g': 6.5 }));
  const found = await barcode(token, '8410188012092');
  assert.equal(found.status, 'found');
  if (found.status !== 'found') return;
  assert.deepEqual([found.food.ref, found.food.name, found.food.brand, found.food.servingG], ['off:8410188012092', 'Yogur griego natural', 'Marca', 30]);
  assert.ok(Math.abs(found.food.per100.salt! - 1) < 1e-9);
  assert.equal(found.food.atwater.warn, false);
  assert.equal((await barcode(token, '8410188012092')).status, 'found');
  assert.equal(off.count('8410188012092'), 1, 'la segunda viene de la caché');
  const call = off.calls.at(-1)!;
  assert.equal(call.userAgent, `jevi/${VERSION} (https://jevi.test)`);
  assert.ok(!call.userAgent?.includes('@'));
  assert.ok(call.fields?.includes('nutriments'));

  assert.equal((await barcode(token, '8437099999991')).status, 'not_found');
  assert.equal((await barcode(token, '8437099999991')).status, 'not_found');
  assert.equal(off.count('8437099999991'), 1, 'caché negativa');

  off.put('8410000000016', { product_name: 'Sidra', nutriments: { energy_100g: 167.4, proteins_100g: 0, carbohydrates_100g: 4, fat_100g: 0, alcohol_100g: 5 } });
  const cider = await barcode(token, '8410000000016');
  assert.equal(cider.status, 'found');
  if (cider.status === 'found') {
    assert.ok(Math.abs(cider.food.per100.kcal - 40) < 0.01, 'sin kcal: de los kj');
    assert.ok(Math.abs(cider.food.per100.alcohol! - 3.945) < 1e-9, 'off da % vol: a gramos');
    assert.equal(cider.food.per100.salt, null);
  }

  off.put('8410000000009', { product_name: 'Sin tabla' });
  assert.deepEqual(await barcode(token, '8410000000009'), { status: 'not_found', ean: '8410000000009', name: 'Sin tabla', brand: null });

  const detail = (await (await get(token, '/api/foods/item?ref=off:8410188012092')).json()) as FoodDetail;
  assert.equal(detail.name, 'Yogur griego natural');
  assert.equal((await get(token, '/api/foods/barcode?ean=8410188012093')).status, 400);
});

test('código de barras: off caído o el cupo lleno dejan la búsqueda pendiente y el trabajo de fondo la resuelve', async () => {
  nextWindow();
  const { token } = testUser('pending-sub');
  off.put('8000500310427', offProduct('Crema de cacao', 539, 6.3, 57.5, 30.9));
  off.failNext(503);
  const pending = await barcode(token, '8000500310427');
  assert.equal(pending.status, 'pending');
  assert.ok(getDb().select().from(offPending).where(eq(offPending.ean, '8000500310427')).get());

  getDb().update(offPending).set({ nextAt: new Date(0) }).run();
  await drainOffLookups();
  assert.equal(getDb().select().from(offPending).all().length, 0);
  const found = await barcode(token, '8000500310427');
  assert.equal(found.status, 'found');
  assert.equal(off.count('8000500310427'), 2);

  off.put('8001505005707', offProduct('Galletas', 450, 7, 70, 15));
  for (let i = 0; i < OFF_BUDGET.requests; i += 1) await offBudget.take(0).catch(() => undefined);
  const busy = testUser('pending-busy');
  assert.equal((await barcode(busy.token, '8001505005707')).status, 'pending');
  assert.equal(off.count('8001505005707'), 0, 'con el cupo lleno no sale nada a off');
});

test('código de barras: cada titular tiene su tope de búsquedas que salen a off', async () => {
  nextWindow();
  const { token } = testUser('limit-sub');
  const codes = ['4006381333931', '4012345678901', '4000417025005', '4005808262465', '4001686301265', '4003994155486', '4011800503819'];
  const statuses = [];
  for (const code of codes) statuses.push((await get(token, `/api/foods/barcode?ean=${code}`)).status);
  assert.equal(statuses.at(-1), 429);
  const other = testUser('limit-other');
  assert.equal((await get(other.token, `/api/foods/barcode?ean=${codes.at(-1)}`)).status, 200);
});

test('la búsqueda de texto ofrece los productos de off que el titular registró, y solo a él', async () => {
  nextWindow();
  const { token } = testUser('offsearch-sub');
  const other = testUser('offsearch-other');
  off.put('8480000590008', offProduct('Hummus clásico', 300, 7, 12, 25));
  assert.equal((await barcode(token, '8480000590008')).status, 'found');
  assert.deepEqual(await search(token, 'hummus'), []);
  await send(token, 'POST', '/api/meals', { localDate: '2026-12-18', slot: 'snack', items: [{ ref: 'off:8480000590008', grams: 50, basis: 'grams' }] });
  assert.deepEqual((await search(token, 'hummus')).map((hit) => hit.ref), ['off:8480000590008']);
  assert.deepEqual(await search(other.token, 'hummus'), []);
});

test('la caché de off no delata lo que escanean otros: ficha y registro como un ean desconocido, y su primera búsqueda cuesta', async () => {
  nextWindow();
  const a = testUser('oracle-a');
  const b = testUser('oracle-b');
  const scanned = '8420000000015';
  const unknown = '8420000000022';
  off.put(scanned, offProduct('Gazpacho', 45, 1, 5, 2.5));
  assert.equal((await barcode(a.token, scanned)).status, 'found');

  const item = async (ean: string) => {
    const res = await get(b.token, `/api/foods/item?ref=off:${ean}`);
    return [res.status, await res.json()];
  };
  assert.deepEqual(await item(scanned), await item(unknown));
  const logOff = async (token: string, ean: string) => {
    const res = await send(token, 'POST', '/api/meals', { localDate: '2026-12-18', slot: 'dinner', items: [{ ref: `off:${ean}`, grams: 250, basis: 'grams' }] });
    return [res.status, await res.json()];
  };
  assert.deepEqual(await logOff(b.token, scanned), await logOff(b.token, unknown));
  assert.deepEqual((await logOff(b.token, scanned))[0], 422);

  // cinco eans nuevos y el de la caché agotan el tope de b: la caché no le sale gratis la primera vez
  for (const ean of ['8420000000039', '8420000000046', '8420000000053', '8420000000060']) assert.equal((await get(b.token, `/api/foods/barcode?ean=${ean}`)).status, 200);
  assert.equal((await get(b.token, `/api/foods/barcode?ean=${unknown}`)).status, 200);
  assert.equal((await barcode(b.token, scanned)).status, 'found');
  assert.equal(off.count(scanned), 1, 'servido de la caché');
  assert.equal((await get(b.token, '/api/foods/barcode?ean=8420000000077')).status, 429);
  assert.equal((await barcode(b.token, scanned)).status, 'found', 'repetir uno que ya vio no gasta');
  assert.equal((await get(b.token, `/api/foods/item?ref=off:${scanned}`)).status, 200);

  // lo registrado se sigue resolviendo sin la fila de visto
  assert.equal((await logOff(a.token, scanned))[0], 201);
  getDb().delete(offSeen).where(eq(offSeen.userId, a.userId)).run();
  assert.equal((await get(a.token, `/api/foods/item?ref=off:${scanned}`)).status, 200);
  assert.equal((await logOff(a.token, scanned))[0], 201);

  // con el cupo global lleno, lo caducado solo vuelve a quien ya lo vio; a los demás, pendiente como lo no cacheado
  nextWindow();
  getDb().update(offProductTable).set({ fetchedAt: new Date(0) }).where(eq(offProductTable.ean, scanned)).run();
  for (let i = 0; i < OFF_BUDGET.requests; i += 1) await offBudget.take(0).catch(() => undefined);
  const c = testUser('oracle-c');
  assert.equal((await barcode(c.token, scanned)).status, 'pending');
  assert.equal((await barcode(c.token, '8420000000084')).status, 'pending');
  assert.equal((await barcode(a.token, scanned)).status, 'found');
});

test('?limit= es un entero de 1 al máximo; negativo, cero, decimal, texto o de más dan el de por defecto', async () => {
  const { token } = testUser('limit-param');
  const total = FOOD_SEARCH_LIMIT.max + 5;
  for (let i = 0; i < total; i += 1) await send(token, 'POST', '/api/foods/mine', { ...homemade, ean: null, name: `Galleta ${i}` });
  const count = async (limit: string) => ((await (await get(token, `/api/foods/search?q=galleta&limit=${limit}`)).json()) as FoodSearchResponse).results.length;
  for (const limit of ['-5', '0', '1.5', 'abc', '1e3', String(FOOD_SEARCH_LIMIT.max + 1), '']) assert.equal(await count(limit), FOOD_SEARCH_LIMIT.default, `limit=${limit}`);
  assert.equal(await count('2'), 2);
  assert.equal(await count(String(FOOD_SEARCH_LIMIT.max)), FOOD_SEARCH_LIMIT.max);
  assert.equal((await search(token, 'galleta')).length, FOOD_SEARCH_LIMIT.default);
});

test('los ids del path son enteros positivos', async () => {
  const { token } = testUser('id-param');
  for (const id of ['0', '-1', '1.5', '1e3', 'abc', '01']) {
    assert.equal((await send(token, 'DELETE', `/api/foods/mine/${id}`, {})).status, 400, `foods ${id}`);
    assert.equal((await send(token, 'DELETE', `/api/meal-items/${id}`, {})).status, 400, `meal-items ${id}`);
  }
});
