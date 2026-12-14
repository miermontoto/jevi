// comidas guardadas del titular (/api/saved-meals): listar, guardar lo registrado un día en un momento, borrar y
// volver a registrar una de un toque (responde el día en que se registró)
import { Hono, type Context } from 'hono';
import { DEFAULT_TIMEZONE, type DayLogResponse, type SavedMeal, type SavedMealsResponse } from '@jevi/contracts';
import { deleteSavedMeal, listSavedMeals } from '../queries/saved-meals.js';
import { dayLogView } from '../services/meals.js';
import { logSavedMeal, saveMeal, savedMealView } from '../services/saved-meals.js';
import { idSchema, savedMealLogSchema, savedMealSchema } from './nutrition-schemas.js';
import { API_ERRORS, HTTP_STATUS } from '../constants.js';
import { requireHealthConsent } from './guards.js';
import type { AppEnv } from '../app-env.js';

const SAVE_ERRORS = {
  not_found: [API_ERRORS.notFound, HTTP_STATUS.notFound],
  library_full: [API_ERRORS.libraryFull, HTTP_STATUS.conflict],
  too_many_items: [API_ERRORS.tooManyItems, HTTP_STATUS.unprocessable],
} as const;

const invalid = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
const notFound = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);

const savedMeals = new Hono<AppEnv>();
savedMeals.use(requireHealthConsent);

savedMeals.get('/', (c) => c.json<SavedMealsResponse>({ meals: listSavedMeals(c.get('user').id).map(savedMealView) }));

savedMeals.post('/', async (c) => {
  const body = savedMealSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  const result = saveMeal(c.get('user').id, body.data);
  if (!('error' in result)) return c.json<SavedMeal>(result, HTTP_STATUS.created);
  const [error, status] = SAVE_ERRORS[result.error];
  return c.json({ error }, status);
});

savedMeals.delete('/:id', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  return deleteSavedMeal(c.get('user').id, id.data) ? c.body(null, HTTP_STATUS.noContent) : notFound(c);
});

savedMeals.post('/:id/log', async (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  const body = savedMealLogSchema.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !body.success) return invalid(c);
  const user = c.get('user');
  if (!logSavedMeal(user.id, id.data, body.data, { timeZone: user.timezone ?? DEFAULT_TIMEZONE, now: Date.now() })) return notFound(c);
  return c.json<DayLogResponse>(dayLogView(user.id, body.data.localDate), HTTP_STATUS.created);
});

export default savedMeals;
