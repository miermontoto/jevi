// texto de una comida → líneas con sus candidatas, sin ia: la gramática de @jevi/foods/parse parte el texto y cada
// trozo se resuelve primero por su nombre exacto (un alimento propio, una receta o un alias revisado) y luego por la
// búsqueda; los gramos salen de la cantidad y las raciones de cada candidata. no registra nada (el titular confirma
// y registra por /api/meals) y el texto no se guarda ni se apunta en ningún log
import { parseMealText, segmentGrams, type MealTextSegment } from '@jevi/foods/parse';
import type { FoodHit, Locale, MealTextLine, MealTextOption } from '@jevi/contracts';
import { getReferenceFood } from '../queries/foods.js';
import { findExactFood, getFood, searchFoods } from './foods.js';

const MEAL_TEXT_OPTIONS = 5;
const REFERENCE_SOURCES: ReadonlySet<FoodHit['source']> = new Set(['ciqual', 'usda']);

// las raciones de foods.sqlite con sus dos etiquetas (la unidad tecleada puede ir en cualquier idioma); el resto, su
// ración propia
function optionFor(userId: number, food: FoodHit, segment: MealTextSegment, locale: Locale): MealTextOption {
  const grams = REFERENCE_SOURCES.has(food.source)
    ? segmentGrams(segment, getReferenceFood(food.ref)?.portions ?? [], null)
    : segmentGrams(segment, [], getFood(userId, food.ref, locale)?.servingG ?? null);
  return { food, grams: grams?.grams ?? null, basis: grams?.basis ?? 'grams' };
}

export function parseMealTextLines(userId: number, text: string, locale: Locale): MealTextLine[] {
  return parseMealText(text).map((segment) => {
    const exact = segment.food ? findExactFood(userId, segment.food, locale) : null;
    const hits = segment.food ? [...(exact ? [exact] : []), ...searchFoods(userId, segment.food, locale, MEAL_TEXT_OPTIONS)] : [];
    const options = hits
      .filter((hit, i) => hits.findIndex((other) => other.ref === hit.ref) === i)
      .slice(0, MEAL_TEXT_OPTIONS)
      .map((food) => optionFor(userId, food, segment, locale));
    return { text: segment.text, food: segment.food, resolved: !!exact && options[0]?.grams !== null, options };
  });
}
