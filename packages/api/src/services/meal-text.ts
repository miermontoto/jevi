// texto de una comida → líneas con sus candidatas, sin ia: la gramática de @jevi/foods/parse parte el texto y cada
// trozo se resuelve primero por su nombre exacto (un alimento propio, una receta o un alias revisado, por índice) y
// luego por la búsqueda; los gramos salen de la cantidad y las raciones de cada candidata, y unos que /api/meals no
// aceptaría (0, infinitos, más de MAX_ITEM_GRAMS) quedan para teclear y la línea sin resolver. cada nombre distinto
// se busca una vez por texto y cada candidata carga sus raciones una vez. no registra nada (el titular confirma y
// registra por /api/meals) y el texto no se guarda ni se apunta en ningún log
import { aliasKey } from '@jevi/foods/schema';
import { parseMealText, segmentGrams, type MealTextSegment, type PortionLike } from '@jevi/foods/parse';
import type { FoodHit, FoodRef, Locale, MealTextLine, MealTextOption } from '@jevi/contracts';
import { getReferenceFood } from '../queries/foods.js';
import { findExactFood, getFood, searchFoods } from './foods.js';
import { MAX_ITEM_GRAMS } from '../constants.js';

const MEAL_TEXT_OPTIONS = 5;
const REFERENCE_SOURCES: ReadonlySet<FoodHit['source']> = new Set(['ciqual', 'usda']);

interface Candidates {
  exact: FoodHit | null;
  options: FoodHit[];
}
interface Measures {
  portions: readonly PortionLike[];
  servingG: number | null;
}

function candidatesOf(userId: number, food: string, locale: Locale): Candidates {
  const exact = findExactFood(userId, food, locale);
  const hits = [...(exact ? [exact] : []), ...searchFoods(userId, food, locale, MEAL_TEXT_OPTIONS)];
  return { exact, options: hits.filter((hit, i) => hits.findIndex((other) => other.ref === hit.ref) === i).slice(0, MEAL_TEXT_OPTIONS) };
}

// las raciones de foods.sqlite con sus dos etiquetas (la unidad tecleada puede ir en cualquier idioma); el resto, su
// ración propia
const measuresOf = (userId: number, food: FoodHit, locale: Locale): Measures =>
  REFERENCE_SOURCES.has(food.source)
    ? { portions: getReferenceFood(food.ref)?.portions ?? [], servingG: null }
    : { portions: [], servingG: getFood(userId, food.ref, locale)?.servingG ?? null };

function optionFor(food: FoodHit, segment: MealTextSegment, { portions, servingG }: Measures): MealTextOption {
  const grams = segmentGrams(segment, portions, servingG);
  const usable = grams && grams.grams > 0 && grams.grams <= MAX_ITEM_GRAMS ? grams : null;
  return { food, grams: usable?.grams ?? null, basis: usable?.basis ?? 'grams' };
}

export function parseMealTextLines(userId: number, text: string, locale: Locale): MealTextLine[] {
  const candidates = new Map<string, Candidates>();
  const measures = new Map<FoodRef, Measures>();
  return parseMealText(text).map((segment) => {
    if (!segment.food) return { text: segment.text, food: segment.food, resolved: false, options: [] };
    const key = aliasKey(segment.food);
    const { exact, options } = candidates.get(key) ?? candidates.set(key, candidatesOf(userId, segment.food, locale)).get(key)!;
    const views = options.map((food) => optionFor(food, segment, measures.get(food.ref) ?? measures.set(food.ref, measuresOf(userId, food, locale)).get(food.ref)!));
    return { text: segment.text, food: segment.food, resolved: !!exact && views[0]?.grams !== null, options: views };
  });
}
