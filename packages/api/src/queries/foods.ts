// alimentos de referencia (ciqual, usda) de foods.sqlite: datos públicos de solo lectura, sin titular. sin la base
// (getFoodsDb null) no hay resultados
import { FOOD_SEARCH_SQL } from '@jevi/foods/schema';
import type { FoodRef, Nutrients } from '@jevi/contracts';
import { getFoodsDb } from '../db/foods.js';

interface FoodRow {
  id: number;
  ref: FoodRef;
  source: 'ciqual' | 'usda';
  name_en: string;
  label_es: string | null;
  label_en: string | null;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number | null;
  sugars: number | null;
  sat_fat: number | null;
  salt: number | null;
  alcohol: number | null;
}

export interface ReferenceFood {
  ref: FoodRef;
  source: 'ciqual' | 'usda';
  names: { en: string; es: string | null };
  per100: Nutrients;
}

export interface ReferencePortion {
  labelEn: string;
  labelEs: string | null;
  grams: number;
}

const FOOD_BY_REF_SQL = `select id, ref, source, name_en, label_es, label_en, kcal, protein, carbs, fat, fiber, sugars, sat_fat, salt, alcohol
from food where ref = ?`;
const PORTIONS_SQL = 'select label_en as labelEn, label_es as labelEs, grams from food_portion where food_id = ? order by seq';

const toReference = (row: FoodRow): ReferenceFood => ({
  ref: row.ref,
  source: row.source,
  names: { en: row.label_en ?? row.name_en, es: row.label_es },
  per100: {
    kcal: row.kcal,
    protein: row.protein,
    carbs: row.carbs,
    fat: row.fat,
    fiber: row.fiber,
    sugars: row.sugars,
    satFat: row.sat_fat,
    salt: row.salt,
    alcohol: row.alcohol,
  },
});

/** `ftsQuery` ya construida con toFtsQuery */
export const searchReferenceFoods = (ftsQuery: string, limit: number): ReferenceFood[] =>
  getFoodsDb()?.prepare<[string, number], FoodRow>(FOOD_SEARCH_SQL).all(ftsQuery, limit).map(toReference) ?? [];

export function getReferenceFood(ref: FoodRef): (ReferenceFood & { portions: ReferencePortion[] }) | null {
  const db = getFoodsDb();
  const row = db?.prepare<[string], FoodRow>(FOOD_BY_REF_SQL).get(ref);
  if (!db || !row) return null;
  return { ...toReference(row), portions: db.prepare<[number], ReferencePortion>(PORTIONS_SQL).all(row.id) };
}
