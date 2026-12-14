// gramática determinista del texto de una comida, en español o inglés y sin ia: «200 g de arroz, 2 huevos y un yogur»
// → un segmento por alimento con su cantidad, su unidad y el texto del alimento. segmentos: saltos de línea, «;», «+»,
// comas y puntos (salvo entre dígitos) e «y/e/and/&» (salvo «y medio», «and a half»). cantidad delante o detrás:
// dígitos con coma o punto, fracciones (1/2, ½), mixtos (1 1/2), palabras (un, dos… veinte, medio, cuarto, docena;
// a, one… twelve, half, quarter, dozen) que se multiplican seguidas (media docena = 6) y se suman con «y/and» (dos y
// medio), y «x2»; lo que va entre paréntesis no cuenta. un número suelto de más de MAX_COUNT sin unidad son gramos
// («arroz 200»); una cantidad imposible (0, infinita) no cuenta, ni ella ni su unidad. los gramos salen de la unidad (masa; volumen a 1 g/ml) o de las raciones del alimento (segmentGrams);
// resolver el alimento es de la api
import { MEAL_TEXT_MAX_CHARS } from '@jevi/contracts';
import { fold } from './schema.js';

type UnitKind = 'mass' | 'volume' | 'household';
interface UnitDef {
  kind: UnitKind;
  // gramos por unidad: la masa y el volumen siempre; lo casero, si no hay una ración del alimento con esa palabra
  grams: number | null;
  // plegadas (sin acentos, minúsculas): las que se teclean y las que nombran la unidad en una etiqueta de ración
  words: readonly string[];
}

export const MEAL_TEXT_UNITS = {
  g: { kind: 'mass', grams: 1, words: ['g', 'gr', 'grs', 'gramo', 'gramos', 'gram', 'grams'] },
  kg: { kind: 'mass', grams: 1000, words: ['kg', 'kgs', 'kilo', 'kilos', 'kilogramo', 'kilogramos', 'kilogram', 'kilograms'] },
  oz: { kind: 'mass', grams: 28.35, words: ['oz', 'ounce', 'ounces'] },
  lb: { kind: 'mass', grams: 453.6, words: ['lb', 'lbs', 'pound', 'pounds', 'libra', 'libras'] },
  ml: { kind: 'volume', grams: 1, words: ['ml', 'mililitro', 'mililitros', 'milliliter', 'milliliters', 'millilitre', 'millilitres'] },
  cl: { kind: 'volume', grams: 10, words: ['cl', 'centilitro', 'centilitros'] },
  l: { kind: 'volume', grams: 1000, words: ['l', 'litro', 'litros', 'liter', 'liters', 'litre', 'litres'] },
  tbsp: { kind: 'household', grams: 15, words: ['cucharada', 'cucharadas', 'cda', 'cdas', 'tbsp', 'tablespoon', 'tablespoons'] },
  tsp: { kind: 'household', grams: 5, words: ['cucharadita', 'cucharaditas', 'cdta', 'cdtas', 'tsp', 'teaspoon', 'teaspoons'] },
  cup: { kind: 'household', grams: 240, words: ['taza', 'tazas', 'cup', 'cups'] },
  glass: { kind: 'household', grams: 200, words: ['vaso', 'vasos', 'glass', 'glasses'] },
  bottle: { kind: 'household', grams: null, words: ['botella', 'botellas', 'botellin', 'botellines', 'tercio', 'tercios', 'bottle', 'bottles'] },
  can: { kind: 'household', grams: null, words: ['lata', 'latas', 'can', 'cans', 'tin', 'tins'] },
  slice: { kind: 'household', grams: null, words: ['rebanada', 'rebanadas', 'loncha', 'lonchas', 'slice', 'slices'] },
  serving: { kind: 'household', grams: null, words: ['racion', 'raciones', 'porcion', 'porciones', 'plato', 'platos', 'serving', 'servings', 'portion', 'portions', 'plate', 'plates', 'bowl', 'bowls'] },
  handful: { kind: 'household', grams: null, words: ['punado', 'punados', 'handful', 'handfuls'] },
  scoop: { kind: 'household', grams: null, words: ['cacito', 'cacitos', 'bola', 'bolas', 'scoop', 'scoops'] },
  pinch: { kind: 'household', grams: null, words: ['pizca', 'pizcas', 'pinch', 'pinches'] },
  sachet: { kind: 'household', grams: null, words: ['sobre', 'sobres', 'sachet', 'sachets', 'packet', 'packets'] },
  piece: { kind: 'household', grams: null, words: ['pieza', 'piezas', 'unidad', 'unidades', 'ud', 'uds', 'piece', 'pieces', 'unit', 'units'] },
} as const satisfies Record<string, UnitDef>;
export type MealTextUnit = keyof typeof MEAL_TEXT_UNITS;

export interface MealTextSegment {
  // el trozo tal como se escribió
  text: string;
  // lo que nombra el alimento ('' si no queda nada)
  food: string;
  amount: number | null;
  unit: MealTextUnit | null;
}

// la ración de un alimento tal como la guarda foods.sqlite (etiqueta en los dos idiomas) o una propia
export interface PortionLike {
  labelEs: string | null;
  labelEn: string;
  grams: number;
}

export interface SegmentGrams {
  grams: number;
  basis: 'grams' | 'portion';
}

export const MEAL_TEXT_MAX_SEGMENTS = 30;
// tope de trabajo por segmento; el del texto entero (MEAL_TEXT_MAX_CHARS) es del contrato
const MAX_SEGMENT_TOKENS = 32;
// sin unidad, hasta aquí se cuentan piezas; más es un peso en gramos («arroz 200»)
const MAX_COUNT = 20;
const GRAM_DECIMALS = 10;

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, quince: 15, veinte: 20,
  medio: 0.5, media: 0.5, cuarto: 0.25, cuartos: 0.25, docena: 12, docenas: 12,
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
  half: 0.5, quarter: 0.25, quarters: 0.25, dozen: 12, dozens: 12,
};
const UNICODE_FRACTIONS: Readonly<Record<string, number>> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };
const AND_WORDS: ReadonlySet<string> = new Set(['y', 'e', 'and']);
const CONNECTORS: ReadonlySet<string> = new Set(['de', 'del', 'of']);
const TIMES: ReadonlySet<string> = new Set(['x', '×', '*']);
const UNIT_BY_WORD = new Map<string, MealTextUnit>(
  Object.entries(MEAL_TEXT_UNITS).flatMap(([unit, def]) => def.words.map((word): [string, MealTextUnit] => [word, unit as MealTextUnit])),
);

const FRACTION_WORDS = 'medio|media|cuarto|half|a half|a quarter|\\d+/\\d+|[½¼¾⅓⅔⅛]';
// sobre el texto con los espacios ya colapsados (SPACES_RE): un espacio literal no deja retroceder al regex
const SPLIT_RE = new RegExp(`[\\n;+]|(?<!\\d)[.,]|[.,](?!\\d)| (?:y|e|and|&) (?!(?:${FRACTION_WORDS})(?![\\p{L}]))`, 'iu');
const SPACES_RE = /[^\S\n]+/g;
const TOKEN_RE = /\d+(?:[.,]\d+)?(?:\/\d+)?|[½¼¾⅓⅔⅛]|\p{L}+|[×*]/gu;
const PARENS_RE = /\([^)]*\)?|\[[^\]]*\]?/g;
const DIGITS_RE = /^\d+(?:[.,]\d+)?$/;
const FRACTION_RE = /^(\d+)\/(\d+)$/;

interface Token {
  raw: string;
  norm: string;
  start: number;
  end: number;
}

const tokenize = (text: string): Token[] => [...text.matchAll(TOKEN_RE)].map((m) => ({ raw: m[0], norm: fold(m[0]), start: m.index, end: m.index + m[0].length }));

// valor de un token numérico; null si no lo es
function numberOf(token: Token | undefined): number | null {
  if (!token) return null;
  if (DIGITS_RE.test(token.norm)) return Number(token.norm.replace(',', '.'));
  const fraction = FRACTION_RE.exec(token.norm);
  if (fraction) return Number(fraction[2]) ? Number(fraction[1]) / Number(fraction[2]) : null;
  return UNICODE_FRACTIONS[token.raw] ?? NUMBER_WORDS[token.norm] ?? null;
}

const isDigits = (token: Token | undefined) => !!token && DIGITS_RE.test(token.norm);
const isFraction = (token: Token | undefined) => !!token && (FRACTION_RE.test(token.norm) || token.raw in UNICODE_FRACTIONS);

// números seguidos desde `i`: se multiplican (media docena), salvo un entero seguido de fracción, que se suma (1 1/2)
function term(tokens: readonly Token[], i: number): { value: number; next: number } | null {
  let value = numberOf(tokens[i]);
  if (value === null) return null;
  let next = i + 1;
  for (let factor = numberOf(tokens[next]); factor !== null; factor = numberOf(tokens[next])) {
    value = isDigits(tokens[next - 1]) && isFraction(tokens[next]) ? value + factor : value * factor;
    next += 1;
  }
  return { value, next };
}

// un término y lo que se le sume con «y/and» detrás (dos y medio, one and a half)
function quantity(tokens: readonly Token[], i: number): { value: number; next: number } | null {
  const first = term(tokens, i);
  if (!first) return null;
  const extra = AND_WORDS.has(tokens[first.next]?.norm ?? '') ? term(tokens, first.next + 1) : null;
  return extra && extra.value < 1 ? { value: first.value + extra.value, next: extra.next } : first;
}

interface Measure {
  amount: number | null;
  unit: MealTextUnit | null;
  next: number;
  // la cantidad es un número suelto en dígitos (sin unidad, «200» son gramos; «dos docenas», no)
  bare: boolean;
}

// cantidad, unidad (con «de» entre medias: un cuarto de kilo) y su «y medio» (un kilo y medio) desde `i`
function measure(tokens: readonly Token[], i: number): Measure | null {
  const amount = quantity(tokens, i);
  let next = amount?.next ?? i;
  const connector = amount && CONNECTORS.has(tokens[next]?.norm ?? '') && UNIT_BY_WORD.has(tokens[next + 1]?.norm ?? '') ? 1 : 0;
  const unit = UNIT_BY_WORD.get(tokens[next + connector]?.norm ?? '') ?? null;
  if (!amount && !unit) return null;
  const bare = amount?.next === i + 1 && isDigits(tokens[i]);
  if (unit) next += connector + 1;
  const extra = unit && amount && AND_WORDS.has(tokens[next]?.norm ?? '') ? term(tokens, next + 1) : null;
  if (extra && extra.value < 1) return { amount: amount!.value + extra.value, unit, next: extra.next, bare };
  return { amount: amount?.value ?? null, unit, next, bare };
}

// «x2» o «2x» en cualquier punto: multiplica la cantidad
function multiplier(tokens: Token[]): number {
  const at = tokens.findIndex((token, i) => (TIMES.has(token.norm) && isDigits(tokens[i + 1])) || (isDigits(token) && TIMES.has(tokens[i + 1]?.norm ?? '')));
  if (at < 0) return 1;
  const [a, b] = [tokens[at]!, tokens[at + 1]!];
  tokens.splice(at, 2);
  return numberOf(isDigits(a) ? a : b)!;
}

const isFiller = (token: Token | undefined) => !!token && (CONNECTORS.has(token.norm) || AND_WORDS.has(token.norm));

// delante («200 g de arroz»), detrás («arroz 200 g», «aguacate y medio») o las dos («1 yogur de 125 g»: la de detrás
// pesa cada unidad); una pieza es contar y, sin unidad, un número suelto de más de MAX_COUNT son gramos
function parseSegment(text: string): MealTextSegment {
  const tokens = tokenize(text).slice(0, MAX_SEGMENT_TOKENS);
  const times = multiplier(tokens);
  const lead = measure(tokens, 0);
  const from = lead ? lead.next + (CONNECTORS.has(tokens[lead.next]?.norm ?? '') ? 1 : 0) : 0;
  const tailStart = lead?.unit ? -1 : tokens.findIndex((_, i) => i > from && measure(tokens, i)?.next === tokens.length);
  const tail = tailStart > 0 ? measure(tokens, tailStart) : null;
  // «aguacate y medio»: la unidad que se nombra más lo de detrás
  const plusOne = !lead && !tail?.unit && AND_WORDS.has(tokens[tailStart - 1]?.norm ?? '') && (tail?.amount ?? 1) < 1;
  let to = tail ? tailStart : tokens.length;
  while (to > from && isFiller(tokens[to - 1])) to -= 1;
  const words = tokens.slice(from, to);
  const found = tail?.unit ? tail : (lead ?? tail);
  const count = lead && tail?.unit ? lead.amount : null;
  const base = found?.amount ?? null;
  const amount = base === null ? (times > 1 ? 1 : null) : (count ?? 1) * (plusOne ? base + 1 : base);
  const unit = found?.unit === 'piece' ? null : (found?.unit ?? null);
  const grams = !unit && found?.bare && !count && amount !== null && amount > MAX_COUNT;
  const total = amount === null ? null : amount * times;
  const impossible = total !== null && !(Number.isFinite(total) && total > 0);
  return {
    text: text.trim(),
    food: words.length ? text.slice(words[0]!.start, words.at(-1)!.end) : '',
    amount: impossible ? null : total,
    unit: impossible ? null : grams ? 'g' : unit,
  };
}

/** los segmentos de un texto de comida, en orden, sin los que no nombran nada; como mucho MEAL_TEXT_MAX_SEGMENTS de
 *  los primeros MEAL_TEXT_MAX_CHARS caracteres */
export const parseMealText = (text: string): MealTextSegment[] =>
  text
    .slice(0, MEAL_TEXT_MAX_CHARS)
    .replace(PARENS_RE, ' ')
    .replace(SPACES_RE, ' ')
    .split(SPLIT_RE)
    .map((part) => part?.trim() ?? '')
    .filter(Boolean)
    .map(parseSegment)
    .filter((segment) => segment.food || segment.amount !== null)
    .slice(0, MEAL_TEXT_MAX_SEGMENTS);

// cuántas unidades trae la etiqueta de una ración («1/2 aguacate» = 0,5; «2 cup» = 2); 1 si no empieza por número
const labelAmount = (label: string): number => quantity(tokenize(label), 0)?.value || 1;
const labelWords = (portion: PortionLike): Set<string> => new Set([portion.labelEs ?? '', portion.labelEn].flatMap((label) => tokenize(label).map((token) => token.norm)));
const perUnit = (portion: PortionLike): number => portion.grams / labelAmount(portion.labelEs ?? portion.labelEn);
const round = (grams: number): number => Math.round(grams * GRAM_DECIMALS) / GRAM_DECIMALS;
const named = (portion: PortionLike, unit: MealTextUnit): boolean => {
  const words = labelWords(portion);
  return MEAL_TEXT_UNITS[unit].words.some((word) => words.has(word));
};
// una ración así no es una pieza del alimento: «12 almendras» no son 12 puñados
const NOT_A_PIECE: readonly MealTextUnit[] = ['handful', 'pinch'];

/** gramos de un segmento con las raciones de su alimento (la primera es la de una unidad) y su ración propia (la del
 *  envase, la de una receta); null si no se pueden saber */
export function segmentGrams({ amount, unit }: Pick<MealTextSegment, 'amount' | 'unit'>, portions: readonly PortionLike[], servingG: number | null): SegmentGrams | null {
  const count = amount ?? 1;
  const piece = portions.find((portion) => !NOT_A_PIECE.some((other) => named(portion, other)));
  const unitServing = servingG ?? (piece ? perUnit(piece) : null);
  if (!unit) return unitServing ? { grams: round(count * unitServing), basis: 'portion' } : null;
  const def: UnitDef = MEAL_TEXT_UNITS[unit];
  if (def.kind !== 'household') return { grams: round(count * def.grams!), basis: 'grams' };
  const labelled = portions.find((portion) => named(portion, unit));
  const grams = labelled ? perUnit(labelled) : ((unit === 'serving' ? unitServing : null) ?? def.grams);
  return grams ? { grams: round(count * grams), basis: 'portion' } : null;
}
