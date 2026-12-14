// estimar comidas con el agente del titular (/api/meal-estimates): las del día (estimando, propuestas, caducadas),
// pedir una por texto o dictado, confirmar las líneas que se queda (se registra como cualquier comida) o descartarla.
// todo bajo el consentimiento de salud; pedir, además, bajo el de ia y con un runner confirmado
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  DEFAULT_LOCALE,
  DEFAULT_TIMEZONE,
  MEAL_INPUT_MAX_CHARS,
  MEAL_SLOTS,
  MEAL_TEXT_INPUT_KINDS,
  type DayLogResponse,
  type MealEstimatesResponse,
  type MealEstimateView,
} from '@jevi/contracts';
import { dayLogView } from '../services/meals.js';
import { confirmMealEstimateItems, discardMealEstimate, listDayEstimates, requestMealEstimate } from '../services/agent/meal-estimates.js';
import { idSchema, localDateSchema } from './nutrition-schemas.js';
import { AGENT_ERROR_STATUS, API_ERRORS, HTTP_STATUS, MAX_ITEM_GRAMS, MAX_MEAL_ITEMS } from '../constants.js';
import { requireHealthConsent } from './guards.js';
import type { AppEnv } from '../app-env.js';

const requestSchema = z
  .object({
    localDate: localDateSchema,
    slot: z.enum(MEAL_SLOTS),
    input: z.enum(MEAL_TEXT_INPUT_KINDS),
    text: z.string().trim().min(1).max(MEAL_INPUT_MAX_CHARS),
  })
  .strict();
const confirmSchema = z
  .object({
    items: z
      .array(z.object({ index: z.number().int().min(0).max(MAX_MEAL_ITEMS), grams: z.number().finite().positive().max(MAX_ITEM_GRAMS) }).strict())
      .min(1)
      .max(MAX_MEAL_ITEMS),
  })
  .strict();
const CONFIRM_ERRORS = {
  not_found: [API_ERRORS.notFound, HTTP_STATUS.notFound],
  closed: [API_ERRORS.closed, AGENT_ERROR_STATUS.closed],
  invalid: [API_ERRORS.invalid, HTTP_STATUS.badRequest],
  unknown_food: [API_ERRORS.unknownFood, HTTP_STATUS.unprocessable],
  too_much_energy: [API_ERRORS.tooMuchEnergy, HTTP_STATUS.unprocessable],
} as const;

const invalid = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);

const estimates = new Hono<AppEnv>();
estimates.use('*', requireHealthConsent);

estimates.get('/', (c) => {
  const date = localDateSchema.safeParse(c.req.query('date'));
  return date.success ? c.json<MealEstimatesResponse>({ estimates: listDayEstimates(c.get('user').id, date.data) }) : invalid(c);
});

estimates.post('/', async (c) => {
  const body = requestSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  const result = requestMealEstimate(c.get('user').id, body.data, Date.now());
  return 'error' in result ? c.json({ error: result.error }, AGENT_ERROR_STATUS[result.error]) : c.json<MealEstimateView>(result, HTTP_STATUS.accepted);
});

estimates.post('/:id/confirm', async (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  const body = confirmSchema.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !body.success) return invalid(c);
  const user = c.get('user');
  const result = confirmMealEstimateItems(user.id, id.data, body.data, { locale: user.locale ?? DEFAULT_LOCALE, timeZone: user.timezone ?? DEFAULT_TIMEZONE, now: Date.now() });
  if ('error' in result) {
    const [error, code] = CONFIRM_ERRORS[result.error];
    return c.json({ error }, code);
  }
  return c.json<DayLogResponse>(dayLogView(user.id, result.localDate), HTTP_STATUS.created);
});

estimates.post('/:id/discard', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  return discardMealEstimate(c.get('user').id, id.data) ? c.body(null, HTTP_STATUS.noContent) : c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
});

export default estimates;
