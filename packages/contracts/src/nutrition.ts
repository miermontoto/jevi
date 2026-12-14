// nutrición: referencias de alimento, nutrientes por 100 g, comprobación atwater-ue, gtin, slots y completitud del
// día, y las formas que viajan por /api/foods, /api/days y /api/meals

// precedencia de búsqueda: propios > recetas > nacionales (ciqual > usda) > off que el titular ya registró; un código
// de barras va a los propios con ese gtin y luego a off
export const FOOD_SOURCES = ['user', 'recipe', 'ciqual', 'usda', 'off'] as const;
export type FoodSource = (typeof FOOD_SOURCES)[number];
// una línea sin alimento detrás (kcal y macros tecleados)
export const MANUAL_SOURCE = 'manual';
export type ItemSource = FoodSource | typeof MANUAL_SOURCE;
export const ITEM_SOURCES = [...FOOD_SOURCES, MANUAL_SOURCE] as const satisfies readonly ItemSource[];

// `<fuente>:<id>`: user:<id de user_food>, recipe:<id de recipe>, ciqual:<alim_code>, usda:<fdc_id>, off:<gtin normalizado>
export type FoodRef = `${FoodSource}:${string}`;
const REF_SEPARATOR = ':';
const NUMERIC_ID_RE = /^[1-9]\d{0,9}$/;

// gramos (salvo kcal); null = la fuente no lo da
export interface Nutrients {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number | null;
  sugars: number | null;
  satFat: number | null;
  salt: number | null;
  alcohol: number | null;
}
export const CORE_NUTRIENT_KEYS = ['kcal', 'protein', 'carbs', 'fat'] as const satisfies readonly (keyof Nutrients)[];
export const OPTIONAL_NUTRIENT_KEYS = ['fiber', 'sugars', 'satFat', 'salt', 'alcohol'] as const satisfies readonly (keyof Nutrients)[];
export const NUTRIENT_KEYS = [...CORE_NUTRIENT_KEYS, ...OPTIONAL_NUTRIENT_KEYS] as const;
export const GRAMS_PER_100 = 100;
// tope físico por 100 g (grasa pura) y de cualquier macro
export const MAX_KCAL_PER_100G = 900;

// solo los nutrientes de una fila con más columnas
export const pickNutrients = (row: Nutrients): Nutrients => Object.fromEntries(NUTRIENT_KEYS.map((key) => [key, row[key]])) as unknown as Nutrients;

// factores del reglamento ue 1169/2011 (anexo xiv), con los hidratos disponibles (sin fibra)
export const ATWATER_EU = { protein: 4, carbs: 4, fat: 9, fiber: 2, alcohol: 7 } as const;
// las kcal declaradas se apartan de las de sus macros más de un 15 %: aviso. por debajo de 10 kcal de diferencia no
// se avisa (redondeo de etiqueta en alimentos de poca energía)
export const ATWATER_WARN_RATIO = 0.15;
export const ATWATER_MIN_DIFF_KCAL = 10;
// una línea de comida por encima se rechaza
export const MAX_ITEM_KCAL = 3_000;

export interface AtwaterCheck {
  expectedKcal: number;
  // (declaradas − esperadas) / declaradas; null con 0 kcal declaradas
  deviation: number | null;
  warn: boolean;
}

export const atwaterKcal = (n: Nutrients): number =>
  ATWATER_EU.protein * n.protein + ATWATER_EU.carbs * n.carbs + ATWATER_EU.fat * n.fat + ATWATER_EU.fiber * (n.fiber ?? 0) + ATWATER_EU.alcohol * (n.alcohol ?? 0);

export function atwaterCheck(n: Nutrients): AtwaterCheck {
  const expectedKcal = atwaterKcal(n);
  const diff = n.kcal - expectedKcal;
  const deviation = n.kcal > 0 ? diff / n.kcal : null;
  return { expectedKcal, deviation, warn: Math.abs(diff) > ATWATER_MIN_DIFF_KCAL && (deviation === null || Math.abs(deviation) > ATWATER_WARN_RATIO) };
}

// nutrientes de `grams` a partir de los de 100 g
export const scaleNutrients = (nutrients: Nutrients, factor: number): Nutrients =>
  Object.fromEntries(NUTRIENT_KEYS.map((key) => [key, nutrients[key] === null ? null : nutrients[key] * factor])) as unknown as Nutrients;

// suma de líneas; un opcional es null solo si ninguna línea lo da
export function sumNutrients(items: readonly Nutrients[]): Nutrients {
  const total = (key: keyof Nutrients) => items.reduce((sum, item) => sum + (item[key] ?? 0), 0);
  return {
    ...Object.fromEntries(CORE_NUTRIENT_KEYS.map((key) => [key, total(key)])),
    ...Object.fromEntries(OPTIONAL_NUTRIENT_KEYS.map((key) => [key, items.some((item) => item[key] !== null) ? total(key) : null])),
  } as unknown as Nutrients;
}

// gtin-8/12/13/14 con dígito de control gs1. un upc-a (12) se guarda como ean-13 con 0 delante, como off
const GTIN_RE = /^(?:\d{8}|\d{12,14})$/;
const UPC_A_LENGTH = 12;
const GTIN_WEIGHTS = [3, 1] as const;

export function normalizeGtin(raw: string): string | null {
  const code = raw.trim();
  if (!GTIN_RE.test(code)) return null;
  const digits = [...code].map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((acc, digit, i) => acc + digit * GTIN_WEIGHTS[i % 2]!, 0);
  if ((10 - (sum % 10)) % 10 !== check) return null;
  return code.length === UPC_A_LENGTH ? `0${code}` : code;
}

export function parseFoodRef(ref: string): { source: FoodSource; id: string } | null {
  const at = ref.indexOf(REF_SEPARATOR);
  const source = ref.slice(0, at) as FoodSource;
  const id = ref.slice(at + 1);
  if (at < 0 || !FOOD_SOURCES.includes(source)) return null;
  if (source === 'off') return normalizeGtin(id) === id ? { source, id } : null;
  return NUMERIC_ID_RE.test(id) ? { source, id } : null;
}

export const foodRef = (source: FoodSource, id: string | number): FoodRef => `${source}${REF_SEPARATOR}${id}`;

export const MEAL_SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

// ciclo de una comida (el de los agentes llega en j5); el registro manual nace confirmado y el día solo suma estas
export const MEAL_STATUSES = ['draft', 'estimating', 'needs_answer', 'proposed', 'confirmed', 'discarded', 'expired'] as const;
export type MealStatus = (typeof MEAL_STATUSES)[number];
export const CONFIRMED_MEAL: MealStatus = 'confirmed';

// lo que el titular declara de un día. sin declarar: con algo registrado es parcial y sin nada, sin registrar (un día
// sin registrar nunca cuenta como cero)
export const DAY_COMPLETENESS = ['complete', 'partial'] as const;
export type DayCompleteness = (typeof DAY_COMPLETENESS)[number];
export type DayStatus = DayCompleteness | 'unlogged';

// cómo se llegó a los gramos de una línea
export const MEAL_ITEM_BASES = ['grams', 'portion', 'manual'] as const;
export type MealItemBasis = (typeof MEAL_ITEM_BASES)[number];

export interface FoodPortion {
  label: string;
  grams: number;
}

export interface FoodHit {
  ref: FoodRef;
  source: FoodSource;
  name: string;
  brand: string | null;
  per100: Nutrients;
}

export interface FoodDetail extends FoodHit {
  // raciones de la fuente (etiqueta en el idioma del titular si la hay); la ración propia o de off va en servingG
  portions: FoodPortion[];
  servingG: number | null;
  atwater: AtwaterCheck;
  ean: string | null;
}

export interface FoodSearchResponse {
  // sin consulta: lo último que registró el titular
  results: FoodHit[];
}

// códigos de error de la api de comida (cuerpo { error }) que la web distingue
export const NUTRITION_ERRORS = {
  unknownFood: 'unknown_food',
  tooMuchEnergy: 'too_much_energy',
  duplicateEan: 'duplicate_ean',
  rateLimited: 'rate_limited',
} as const;
export type NutritionError = (typeof NUTRITION_ERRORS)[keyof typeof NUTRITION_ERRORS];

export const BARCODE_STATUSES = ['found', 'not_found', 'pending'] as const;
export type BarcodeStatus = (typeof BARCODE_STATUSES)[number];
export type BarcodeResponse =
  | { status: 'found'; food: FoodDetail }
  // off no lo tiene o no trae nutrición (entonces con el nombre que dé): se puede crear como alimento propio
  | { status: 'not_found'; ean: string; name: string | null; brand: string | null }
  // el cupo de off está lleno o off no respondió: se reintenta en segundo plano
  | { status: 'pending'; ean: string; retryAfterMs: number };

export interface UserFoodInput {
  name: string;
  brand?: string | null;
  ean?: string | null;
  servingG?: number | null;
  per100: Nutrients;
}

export interface UserFood extends Required<UserFoodInput> {
  id: number;
  ref: FoodRef;
}

export interface UserFoodsResponse {
  foods: UserFood[];
}

export type MealItemInput =
  | { ref: FoodRef; grams: number; basis: Exclude<MealItemBasis, 'manual'> }
  // nutrientes de la línea entera, no por 100 g
  | { name: string; nutrients: Nutrients };

export interface MealCreateRequest {
  localDate: string;
  slot: MealSlot;
  items: MealItemInput[];
}

export interface MealItemView {
  id: number;
  ref: FoodRef | null;
  source: ItemSource;
  name: string;
  brand: string | null;
  grams: number | null;
  basis: MealItemBasis;
  nutrients: Nutrients;
}

export interface DayMeal {
  id: number;
  slot: MealSlot;
  items: MealItemView[];
}

export interface DayLogResponse {
  date: string;
  status: DayStatus;
  totals: Nutrients;
  meals: DayMeal[];
}

export interface DayCompletenessRequest {
  completeness: DayCompleteness;
}

export interface MealItemPatch {
  grams: number;
}
