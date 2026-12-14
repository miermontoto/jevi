// alimentos (/api/foods/*): búsqueda con precedencia, ficha, código de barras (propios y open food facts) y los
// alimentos propios del titular, con tope por titular. lo que identifica un alimento va en la query o el cuerpo, nunca en el path: el
// access log registra el path y no la query
import { Hono, type Context } from 'hono';
import { DEFAULT_LOCALE, HEALTH_DATA_CONSENT, MEAL_LIBRARY_LIMITS, type BarcodeResponse, type FoodDetail, type FoodSearchResponse, type UserFood, type UserFoodsResponse } from '@jevi/contracts';
import { hasActiveConsent } from '../queries/consents.js';
import { DuplicateEanError, countUserFoods, createUserFood, deleteUserFood, listUserFoods, updateUserFood } from '../queries/user-foods.js';
import { getFood, lookupBarcode, searchFoods, userFoodView } from '../services/foods.js';
import { foodRefSchema, gtinSchema, idSchema, searchLimitSchema, userFoodSchema } from './nutrition-schemas.js';
import { API_ERRORS, FOOD_QUERY_MAX_LENGTH, HTTP_STATUS } from '../constants.js';
import { requireHealthConsent } from './guards.js';
import type { AppEnv } from '../app-env.js';

const localeOf = (c: Context<AppEnv>) => c.get('user').locale ?? DEFAULT_LOCALE;
const invalid = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
const notFound = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
const duplicateEan = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.duplicateEan }, HTTP_STATUS.conflict);

const foods = new Hono<AppEnv>();
foods.use(requireHealthConsent);

foods.get('/search', (c) => {
  const query = c.req.query('q') ?? '';
  const limit = searchLimitSchema.parse(c.req.query('limit'));
  if (query.length > FOOD_QUERY_MAX_LENGTH) return invalid(c);
  return c.json<FoodSearchResponse>({ results: searchFoods(c.get('user').id, query, localeOf(c), limit) });
});

foods.get('/item', (c) => {
  const ref = foodRefSchema.safeParse(c.req.query('ref'));
  if (!ref.success) return invalid(c);
  const food = getFood(c.get('user').id, ref.data, localeOf(c));
  return food ? c.json<FoodDetail>(food) : notFound(c);
});

// el consentimiento se mira otra vez tras la espera de off: retirado entretanto, off_seen no se escribe
foods.get('/barcode', async (c) => {
  const ean = gtinSchema.safeParse(c.req.query('ean'));
  if (!ean.success) return invalid(c);
  const userId = c.get('user').id;
  const result = await lookupBarcode(userId, ean.data, localeOf(c), { allowed: () => hasActiveConsent(userId, HEALTH_DATA_CONSENT), retry: true });
  if (result === 'revoked') return c.json({ error: API_ERRORS.consent }, HTTP_STATUS.forbidden);
  return result === 'rate_limited' ? c.json({ error: API_ERRORS.rateLimited }, HTTP_STATUS.tooManyRequests) : c.json<BarcodeResponse>(result);
});

foods.get('/mine', (c) => c.json<UserFoodsResponse>({ foods: listUserFoods(c.get('user').id).map(userFoodView) }));

foods.post('/mine', async (c) => {
  const input = userFoodSchema.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return invalid(c);
  const userId = c.get('user').id;
  if (countUserFoods(userId) >= MEAL_LIBRARY_LIMITS.userFoods) return c.json({ error: API_ERRORS.libraryFull }, HTTP_STATUS.conflict);
  try {
    return c.json<UserFood>(userFoodView(createUserFood(userId, input.data)), HTTP_STATUS.created);
  } catch (err) {
    if (err instanceof DuplicateEanError) return duplicateEan(c);
    throw err;
  }
});

foods.put('/mine/:id', async (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  const input = userFoodSchema.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !input.success) return invalid(c);
  try {
    const row = updateUserFood(c.get('user').id, id.data, input.data);
    return row ? c.json<UserFood>(userFoodView(row)) : notFound(c);
  } catch (err) {
    if (err instanceof DuplicateEanError) return duplicateEan(c);
    throw err;
  }
});

// las líneas ya registradas con él conservan su foto de nutrientes
foods.delete('/mine/:id', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  return deleteUserFood(c.get('user').id, id.data) ? c.body(null, HTTP_STATUS.noContent) : notFound(c);
});

export default foods;
