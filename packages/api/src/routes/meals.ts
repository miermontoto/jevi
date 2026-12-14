// registro del día (/api/days/:fecha, /api/meals, /api/meal-items/:id): el día con sus comidas, totales y estado, la
// completitud declarada, registrar una comida, partir el texto de una comida en líneas (sin registrar, con un tope
// por titular) y corregir o borrar una línea. el texto va en el cuerpo de un post: nunca en el path ni en un log
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { DAY_COMPLETENESS, DEFAULT_LOCALE, DEFAULT_TIMEZONE, type DayLogResponse, type MealItemView, type MealTextResponse } from '@jevi/contracts';
import { deleteMealItem, setDayCompleteness, TooMuchEnergyError, updateMealItemGrams } from '../queries/meals.js';
import { parseMealTextLines } from '../services/meal-text.js';
import { dayLogView, logMeal, mealItemView } from '../services/meals.js';
import { idSchema, localDateSchema, mealItemPatchSchema, mealSchema, mealTextSchema } from './nutrition-schemas.js';
import { WindowLimiter } from '../rate-limit.js';
import { API_ERRORS, HTTP_STATUS, MEAL_TEXT_LIMIT } from '../constants.js';
import { requireHealthConsent } from './guards.js';
import type { AppEnv } from '../app-env.js';

const completenessSchema = z.object({ completeness: z.enum(DAY_COMPLETENESS) }).strict();
// va en /api: un use('*') alcanzaría también las rutas de cuenta, así que el gate de salud va por prefijo
const MEAL_PATHS = ['/days/*', '/meals', '/meals/*', '/meal-items/*'] as const;
const LOG_ERRORS = { unknown_food: API_ERRORS.unknownFood, too_much_energy: API_ERRORS.tooMuchEnergy } as const;

const invalid = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
const notFound = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
const parseLimiter = new WindowLimiter(MEAL_TEXT_LIMIT.max, MEAL_TEXT_LIMIT.windowMs);

const meals = new Hono<AppEnv>();
MEAL_PATHS.forEach((path) => meals.use(path, requireHealthConsent));

meals.get('/days/:date', (c) => {
  const date = localDateSchema.safeParse(c.req.param('date'));
  return date.success ? c.json<DayLogResponse>(dayLogView(c.get('user').id, date.data)) : invalid(c);
});

meals.put('/days/:date/completeness', async (c) => {
  const date = localDateSchema.safeParse(c.req.param('date'));
  const body = completenessSchema.safeParse(await c.req.json().catch(() => null));
  if (!date.success || !body.success) return invalid(c);
  setDayCompleteness(c.get('user').id, date.data, body.data.completeness);
  return c.json<DayLogResponse>(dayLogView(c.get('user').id, date.data));
});

meals.post('/meals', async (c) => {
  const body = mealSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  const user = c.get('user');
  const result = logMeal(user.id, body.data, { locale: user.locale ?? DEFAULT_LOCALE, timeZone: user.timezone ?? DEFAULT_TIMEZONE, now: Date.now() });
  if ('error' in result) return c.json({ error: LOG_ERRORS[result.error] }, HTTP_STATUS.unprocessable);
  return c.json<DayLogResponse>(dayLogView(user.id, body.data.localDate), HTTP_STATUS.created);
});

meals.post('/meals/parse', async (c) => {
  const user = c.get('user');
  if (!parseLimiter.take(String(user.id))) return c.json({ error: API_ERRORS.rateLimited }, HTTP_STATUS.tooManyRequests);
  const body = mealTextSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  return c.json<MealTextResponse>({ lines: parseMealTextLines(user.id, body.data.text, user.locale ?? DEFAULT_LOCALE) });
});

meals.patch('/meal-items/:id', async (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  const body = mealItemPatchSchema.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !body.success) return invalid(c);
  try {
    const item = updateMealItemGrams(c.get('user').id, id.data, body.data.grams);
    return item ? c.json<MealItemView>(mealItemView(item)) : notFound(c);
  } catch (err) {
    if (err instanceof TooMuchEnergyError) return c.json({ error: API_ERRORS.tooMuchEnergy }, HTTP_STATUS.unprocessable);
    throw err;
  }
});

meals.delete('/meal-items/:id', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  return deleteMealItem(c.get('user').id, id.data) ? c.body(null, HTTP_STATUS.noContent) : notFound(c);
});

export default meals;
