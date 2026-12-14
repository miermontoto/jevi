// estimar comidas con el agente del titular (/api/meal-estimates): las del día (estimando, propuestas, caducadas),
// pedir una por texto, dictado o foto, confirmar las líneas que se queda (se registra como cualquier comida) o
// descartarla. todo bajo el consentimiento de salud; pedir, además, bajo el de ia y con un runner confirmado. la foto
// llega en multipart con su propio tope de cuerpo, tras la sesión (el de 1 MiB de /api la exime), y antes de leerlo
// se miran lo barato (runner, consentimiento y cupo) y el tope de subidas del titular
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  AGENT_ERRORS,
  DEFAULT_LOCALE,
  DEFAULT_TIMEZONE,
  MEAL_INPUT_MAX_CHARS,
  MEAL_PHOTO_FIELD,
  MEAL_SLOTS,
  MEAL_TEXT_INPUT_KINDS,
  type AgentError,
  type DayLogResponse,
  type MealEstimatesResponse,
  type MealEstimateView,
} from '@jevi/contracts';
import { dayLogView } from '../services/meals.js';
import { confirmMealEstimateItems, discardMealEstimate, listDayEstimates, mealEstimateAllowed, requestMealEstimate } from '../services/agent/meal-estimates.js';
import { WindowLimiter } from '../rate-limit.js';
import { idSchema, localDateSchema } from './nutrition-schemas.js';
import { AGENT_ERROR_STATUS, API_ERRORS, HTTP_STATUS, MAX_ITEM_GRAMS, MAX_MEAL_ITEMS, MEAL_PHOTO } from '../constants.js';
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
const photoFieldsSchema = z
  .object({
    localDate: localDateSchema,
    slot: z.enum(MEAL_SLOTS),
    text: z.string().trim().max(MEAL_INPUT_MAX_CHARS).optional(),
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
const accepted = (c: Context<AppEnv>, result: MealEstimateView | { error: AgentError }) =>
  'error' in result ? c.json({ error: result.error }, AGENT_ERROR_STATUS[result.error]) : c.json<MealEstimateView>(result, HTTP_STATUS.accepted);
const photoTooLarge = (c: Context<AppEnv>) => c.json({ error: AGENT_ERRORS.photoTooLarge }, AGENT_ERROR_STATUS.photo_too_large);
const uploadLimiter = new WindowLimiter(MEAL_PHOTO.uploadLimit.max, MEAL_PHOTO.uploadLimit.windowMs);
const photoGate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const userId = c.get('user').id;
  const allowed = mealEstimateAllowed(userId, Date.now());
  if ('error' in allowed) return c.json({ error: allowed.error }, AGENT_ERROR_STATUS[allowed.error]);
  if (!uploadLimiter.take(String(userId))) return c.json({ error: AGENT_ERRORS.quota }, AGENT_ERROR_STATUS.quota);
  await next();
};

const estimates = new Hono<AppEnv>();
estimates.use('*', requireHealthConsent);

estimates.get('/', (c) => {
  const date = localDateSchema.safeParse(c.req.query('date'));
  return date.success ? c.json<MealEstimatesResponse>({ estimates: listDayEstimates(c.get('user').id, date.data) }) : invalid(c);
});

estimates.post('/', async (c) => {
  const body = requestSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  return accepted(c, await requestMealEstimate(c.get('user').id, body.data, Date.now()));
});

estimates.post('/photo', photoGate, bodyLimit({ maxSize: MEAL_PHOTO.bodyBytes, onError: photoTooLarge }), async (c) => {
  const form = await c.req.parseBody().catch(() => null);
  const photo = form?.[MEAL_PHOTO_FIELD];
  const { [MEAL_PHOTO_FIELD]: _, ...rest } = form ?? {};
  const fields = photoFieldsSchema.safeParse(rest);
  if (!(photo instanceof File) || !fields.success) return invalid(c);
  const text = fields.data.text || null;
  const request = { localDate: fields.data.localDate, slot: fields.data.slot, input: 'photo' as const, text, photo: new Uint8Array(await photo.arrayBuffer()) };
  return accepted(c, await requestMealEstimate(c.get('user').id, request, Date.now()));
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
