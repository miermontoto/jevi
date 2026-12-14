// peso (/api/weights): el que cuenta cada día (manual > dispositivo > hevy) y el manual del titular, que se pone o
// se quita por fecha local. un manual no lleva hevy_derived: desconectar hevy no lo borra
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { addDays, DEFAULT_TIMEZONE, localDate, WEIGHT_LIMITS, type WeightsResponse } from '@jevi/contracts';
import { deleteManualWeight, listEffectiveWeights, upsertManualWeight } from '../queries/weights.js';
import { localDateSchema } from './nutrition-schemas.js';
import { API_ERRORS, HTTP_STATUS, WEIGHTS_DEFAULT_DAYS, WEIGHTS_MAX_DAYS } from '../constants.js';
import { requireHealthConsent } from './guards.js';
import type { AppEnv } from '../app-env.js';

// un día de margen: la zona del navegador puede ir por delante de la guardada
const FUTURE_MARGIN_DAYS = 1;
const MS_PER_DAY = 86_400_000;

const weightSchema = z
  .object({
    kg: z.number().finite().min(WEIGHT_LIMITS.minKg).max(WEIGHT_LIMITS.maxKg),
    fatPct: z
      .number()
      .finite()
      .min(WEIGHT_LIMITS.minFatPct)
      .max(WEIGHT_LIMITS.maxFatPct)
      .nullish()
      .transform((value) => value ?? null),
  })
  .strict();

const invalid = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
const todayOf = (c: Context<AppEnv>) => localDate(Date.now(), c.get('user').timezone ?? DEFAULT_TIMEZONE);

// fecha de la ruta, válida y no más allá de mañana
function routeDate(c: Context<AppEnv>): string | null {
  const date = localDateSchema.safeParse(c.req.param('date'));
  return date.success && date.data <= addDays(todayOf(c), FUTURE_MARGIN_DAYS) ? date.data : null;
}

const weights = new Hono<AppEnv>();
weights.use(requireHealthConsent);

weights.get('/', (c) => {
  const to = c.req.query('to') ?? todayOf(c);
  const from = c.req.query('from') ?? addDays(to, -WEIGHTS_DEFAULT_DAYS);
  const range = z.tuple([localDateSchema, localDateSchema]).safeParse([from, to]);
  if (!range.success || from > to || Date.parse(to) - Date.parse(from) > WEIGHTS_MAX_DAYS * MS_PER_DAY) return invalid(c);
  return c.json<WeightsResponse>({ entries: listEffectiveWeights(c.get('user').id, from, to) });
});

weights.put('/:date', async (c) => {
  const date = routeDate(c);
  const body = weightSchema.safeParse(await c.req.json().catch(() => null));
  if (!date || !body.success) return invalid(c);
  upsertManualWeight(c.get('user').id, date, body.data.kg, body.data.fatPct);
  return c.body(null, HTTP_STATUS.noContent);
});

weights.delete('/:date', (c) => {
  const date = routeDate(c);
  if (!date) return invalid(c);
  return deleteManualWeight(c.get('user').id, date) ? c.body(null, HTTP_STATUS.noContent) : c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
});

export default weights;
