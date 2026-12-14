// open food facts: solo GET /api/v2/product/{gtin}.json en un fallo de caché, con el user-agent de la app (sin datos
// personales). la caché (off_product) guarda la forma normalizada; not_found es la negativa. el cupo es global (12 por
// minuto entre todos) y cada titular tiene su tope; los dos los gasta todo ean nuevo para el titular, en caché o
// no (off_seen marca los que ya vio, que repiten gratis mientras sigan frescos). sin hueco u off caído, la búsqueda
// queda pendiente (off_pending) y drainOffLookups la reintenta con espera creciente. la petición sale sin span: su
// url lleva el código de un producto que alguien come, y los logs solo llevan el status
import { context, ROOT_CONTEXT } from '@opentelemetry/api';
import { z } from 'zod';
import { createLogger } from '@platform/observability';
import { MAX_KCAL_PER_100G, GRAMS_PER_100, type Nutrients } from '@jevi/contracts';
import { config } from '../config.js';
import { dropOffLookup, enqueueOffLookup, getOffProduct, hasSeenOffProduct, listDueOffLookups, rescheduleOffLookup, saveOffProduct } from '../queries/off.js';
import { WindowLimiter } from '../rate-limit.js';
import { BudgetBusyError, createRequestBudget } from '../request-budget.js';
import type { OffProductData, OffProductRow } from '../db/schema.js';
import {
  APP_HOMEPAGE,
  APP_NAME,
  OFF_BUDGET,
  OFF_FIELDS,
  OFF_FOUND_TTL_MS,
  OFF_NOT_FOUND_TTL_MS,
  OFF_PENDING,
  OFF_PRODUCT_URL,
  OFF_REQUEST_TIMEOUT_MS,
  OFF_USER_LIMIT,
  VERSION,
  type OffProductStatus,
} from '../constants.js';

const log = createLogger('off');
const HTTP = { notFound: 404, tooMany: 429 } as const;
const FOUND = 1;
const KJ_PER_KCAL = 4.184;
const SALT_PER_SODIUM = 2.5;
// off da el alcohol en % vol: g por 100 ml ≈ g por 100 g en una bebida
const ETHANOL_G_PER_ML = 0.789;
const NAME_LOCALES = ['es', 'en'] as const;

export const offBudget = createRequestBudget(OFF_BUDGET);
const userLimiter = new WindowLimiter(OFF_USER_LIMIT.max, OFF_USER_LIMIT.windowMs);

// off no respondió, respondió 429/5xx o con una forma desconocida: se reintenta más tarde
export class OffUnavailableError extends Error {}

const productSchema = z
  .object({
    product_name: z.string().nullish(),
    product_name_es: z.string().nullish(),
    product_name_en: z.string().nullish(),
    generic_name: z.string().nullish(),
    brands: z.string().nullish(),
    serving_quantity: z.union([z.number(), z.string()]).nullish(),
    nutriments: z.record(z.unknown()).nullish(),
  })
  .passthrough();
const responseSchema = z.object({ status: z.number().optional(), product: productSchema.nullish() }).passthrough();
type OffApiProduct = z.infer<typeof productSchema>;

export const offUserAgent = (): string => `${APP_NAME}/${VERSION} (${config.publicOrigin ?? APP_HOMEPAGE})`;

const positive = (value: unknown): number | null => {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
};
const text = (value: string | null | undefined): string | null => value?.trim() || null;

// por 100 g de la etiqueta (las claves _100g de off); null si faltan kcal o macros o no son físicamente posibles
function per100Of(nutriments: Record<string, unknown>): Nutrients | null {
  const get = (key: string) => positive(nutriments[`${key}_100g`]);
  const kj = get('energy-kj') ?? get('energy');
  const kcal = get('energy-kcal') ?? (kj === null ? null : kj / KJ_PER_KCAL);
  const [protein, carbs, fat] = [get('proteins'), get('carbohydrates'), get('fat')];
  if (kcal === null || protein === null || carbs === null || fat === null) return null;
  if (kcal > MAX_KCAL_PER_100G || [protein, carbs, fat].some((g) => g > GRAMS_PER_100)) return null;
  const sodium = get('sodium');
  const alcohol = get('alcohol');
  return {
    kcal,
    protein,
    carbs,
    fat,
    fiber: get('fiber'),
    sugars: get('sugars'),
    satFat: get('saturated-fat'),
    salt: get('salt') ?? (sodium === null ? null : sodium * SALT_PER_SODIUM),
    alcohol: alcohol === null ? null : alcohol * ETHANOL_G_PER_ML,
  };
}

const normalize = (product: OffApiProduct): OffProductData => ({
  name: text(product.product_name) ?? text(product.generic_name),
  names: Object.fromEntries(NAME_LOCALES.flatMap((locale) => (text(product[`product_name_${locale}`]) ? [[locale, text(product[`product_name_${locale}`])!]] : []))),
  brand: text(product.brands?.split(',')[0]),
  servingG: positive(product.serving_quantity) || null,
  per100: product.nutriments ? per100Of(product.nutriments) : null,
});

async function fetchOffProduct(ean: string): Promise<{ status: OffProductStatus; data: OffProductData | null }> {
  let res: Response;
  try {
    res = await context.with(ROOT_CONTEXT, () =>
      fetch(`${OFF_PRODUCT_URL}${ean}.json?fields=${OFF_FIELDS}`, {
        headers: { 'user-agent': offUserAgent(), accept: 'application/json' },
        signal: AbortSignal.timeout(OFF_REQUEST_TIMEOUT_MS),
      }),
    );
  } catch (err) {
    throw new OffUnavailableError((err as Error).name);
  }
  if (res.status === HTTP.tooMany) offBudget.pause(OFF_BUDGET.windowMs);
  if (res.status === HTTP.notFound) return { status: 'not_found', data: null };
  if (!res.ok) throw new OffUnavailableError(`http ${res.status}`);
  const body = responseSchema.safeParse(await res.json().catch(() => null));
  if (!body.success) throw new OffUnavailableError('forma desconocida');
  return body.data.status === FOUND && body.data.product ? { status: 'found', data: normalize(body.data.product) } : { status: 'not_found', data: null };
}

const hasRoom = (): Promise<boolean> =>
  offBudget.take(0).then(
    () => true,
    (err: unknown) => {
      if (err instanceof BudgetBusyError) return false;
      throw err;
    },
  );

const isFresh = (row: OffProductRow, now: number): boolean =>
  now - row.fetchedAt.getTime() < (row.status === 'found' ? OFF_FOUND_TTL_MS : OFF_NOT_FOUND_TTL_MS);

export type OffLookup = OffProductRow | 'pending' | 'rate_limited';

/**
 * la caché si el titular ya vio el producto y sigue fresca; si no, off. un ean nuevo para el titular gasta su tope y
 * un hueco del cupo global aunque esté en caché, y lo caducado solo vuelve a quien ya lo vio: ni el coste ni la
 * respuesta delatan si otro titular lo escaneó. con retry, una que no tuvo hueco queda pendiente de fondo
 */
export async function lookupOffProduct(userId: number, ean: string, retry: boolean): Promise<OffLookup> {
  const now = Date.now();
  const cached = getOffProduct(ean);
  const fresh = cached && isFresh(cached, now) ? cached : null;
  const visible = hasSeenOffProduct(userId, ean) ? cached : null;
  if (visible && fresh) return fresh;
  // diferencia aceptada: un acierto de caché responde antes que una petición a off
  if (!userLimiter.take(String(userId))) return visible ?? 'rate_limited';
  // sin retry (lo pidió un agente), nada queda reintentándose de fondo con el cupo de todos
  const pending = (retryAt: number): OffLookup => {
    if (!fresh && retry) enqueueOffLookup(ean, new Date(retryAt));
    return visible ?? 'pending';
  };
  if (!(await hasRoom())) return pending(now);
  if (fresh) return fresh;
  try {
    const { status, data } = await fetchOffProduct(ean);
    const fetchedAt = new Date();
    saveOffProduct(ean, status, data, fetchedAt);
    return { ean, status, data, fetchedAt };
  } catch (err) {
    if (!(err instanceof OffUnavailableError)) throw err;
    log.warn(`open food facts no disponible (${err.message}): búsqueda pendiente`);
    return pending(now + OFF_PENDING.retryBaseMs);
  }
}

/** trabajo de fondo: las pendientes que tocan, mientras el cupo deje hueco */
export async function drainOffLookups(): Promise<void> {
  for (const { ean, attempts } of listDueOffLookups(new Date(), OFF_PENDING.batch)) {
    if (!(await hasRoom())) return;
    try {
      const { status, data } = await fetchOffProduct(ean);
      saveOffProduct(ean, status, data, new Date());
    } catch (err) {
      if (!(err instanceof OffUnavailableError)) throw err;
      const tries = attempts + 1;
      log.warn(`open food facts no disponible (${err.message}) en el intento ${tries} de una búsqueda pendiente`);
      if (tries >= OFF_PENDING.maxAttempts) dropOffLookup(ean);
      else rescheduleOffLookup(ean, tries, new Date(Date.now() + OFF_PENDING.retryBaseMs * 2 ** attempts));
    }
  }
}
