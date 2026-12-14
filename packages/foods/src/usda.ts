// usda fooddata central (csv de foundation foods y sr legacy): food.csv, food_nutrient.csv, food_portion.csv y
// measure_unit.csv. los hidratos de usda son "by difference" (con fibra): disponibles = by summation si lo hay, si no
// by difference − fibra. la energía: 208 (kcal), si no atwater específica (958) o general (957), y si no hay
// ninguna, la ue de sus macros. sal = sodio × 2,5
import { atwaterKcal, CORE_NUTRIENT_KEYS, foodRef, type Nutrients } from '@jevi/contracts';
import { forEachCsvRecord, readCsvRecords } from './csv.js';
import type { Dataset } from './schema.js';
import type { FoodRow, ParseResult, SourcePortion } from './types.js';

export const USDA_FILES = ['food.csv', 'food_nutrient.csv', 'food_portion.csv', 'measure_unit.csv', 'foundation_food.csv', 'sr_legacy_food.csv'] as const;
export type UsdaFile = (typeof USDA_FILES)[number];

// fichero que lista los fdc_id del dataset (con su NDB_number)
const DATASET_LIST: Readonly<Record<Exclude<Dataset, 'ciqual'>, UsdaFile>> = { usda_foundation: 'foundation_food.csv', usda_sr_legacy: 'sr_legacy_food.csv' };

const NUTRIENT_IDS = {
  energy: ['1008', '2048', '2047'],
  protein: ['1003'],
  fat: ['1004'],
  carbsByDifference: ['1005'],
  carbsBySummation: ['1050'],
  fiber: ['1079'],
  sugars: ['2000', '1063'],
  satFat: ['1258'],
  sodiumMg: ['1093'],
  alcohol: ['1018'],
} as const;
type UsdaNutrient = keyof typeof NUTRIENT_IDS;
const NUTRIENT_OF = new Map<string, UsdaNutrient>(Object.entries(NUTRIENT_IDS).flatMap(([key, ids]) => ids.map((id) => [id, key as UsdaNutrient])));
const SALT_PER_SODIUM_MG = 2.5 / 1000;
// unidades que no dan una ración legible
const SKIPPED_UNITS: ReadonlySet<string> = new Set(['RACC']);
const UNDETERMINED_UNIT = 'undetermined';

const amountOf = (raw: string): number | null => (raw === '' ? null : Number.isFinite(Number(raw)) ? Number(raw) : null);

// "1 cup, chopped", "2 tablespoon"
const portionLabel = (amount: string, unit: string | undefined, description: string, modifier: string): string =>
  `${Number(amount) || 1} ${[unit === UNDETERMINED_UNIT ? '' : unit, description, modifier].filter(Boolean).join(', ')}`.trim();

export function parseUsda(files: ReadonlyMap<UsdaFile, string>, dataset: Exclude<Dataset, 'ciqual'>, skipNdb: ReadonlySet<string> = new Set()): ParseResult & { ndb: Set<string> } {
  const read = (name: UsdaFile) => files.get(name) ?? '';
  const listed = readCsvRecords(read(DATASET_LIST[dataset]));
  const ndbOf = new Map(listed.map((r) => [r.fdc_id!, r.NDB_number ?? '']));
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => {
    skipped[reason] = (skipped[reason] ?? 0) + 1;
  };

  const names = new Map<string, string>();
  forEachCsvRecord(read('food.csv'), (r) => {
    if (ndbOf.has(r.fdc_id!)) names.set(r.fdc_id!, r.description!.trim());
  });

  // por alimento, el valor de cada nutriente según el orden de preferencia de sus ids
  const nutrients = new Map<string, Map<string, number>>();
  forEachCsvRecord(read('food_nutrient.csv'), (r) => {
    if (!names.has(r.fdc_id!) || !NUTRIENT_OF.has(r.nutrient_id!)) return;
    const amount = amountOf(r.amount!);
    if (amount === null) return;
    const byId = nutrients.get(r.fdc_id!) ?? new Map<string, number>();
    byId.set(r.nutrient_id!, amount);
    nutrients.set(r.fdc_id!, byId);
  });

  const units = new Map(readCsvRecords(read('measure_unit.csv')).map((r) => [r.id!, r.name!]));
  const portions = new Map<string, SourcePortion[]>();
  forEachCsvRecord(read('food_portion.csv'), (r) => {
    const grams = amountOf(r.gram_weight!);
    const unit = units.get(r.measure_unit_id!);
    if (!names.has(r.fdc_id!) || !grams || grams <= 0 || (unit && SKIPPED_UNITS.has(unit))) return;
    const label = portionLabel(r.amount!, unit, r.portion_description ?? '', r.modifier ?? '');
    const list = portions.get(r.fdc_id!) ?? [];
    if (!list.some((p) => p.labelEn === label)) list.push({ labelEn: label, labelEs: null, grams });
    portions.set(r.fdc_id!, list);
  });

  const ndb = new Set<string>();
  const foods = [...names].flatMap(([fdcId, name]): FoodRow[] => {
    if (skipNdb.has(ndbOf.get(fdcId)!)) {
      skip('ya en foundation (mismo NDB)');
      return [];
    }
    const byId = nutrients.get(fdcId);
    const pick = (key: UsdaNutrient) => NUTRIENT_IDS[key].map((id) => byId?.get(id)).find((v) => v !== undefined) ?? null;
    const fiber = pick('fiber');
    const byDifference = pick('carbsByDifference');
    const sodium = pick('sodiumMg');
    const partial = {
      protein: pick('protein'),
      carbs: pick('carbsBySummation') ?? (byDifference === null ? null : Math.max(0, byDifference - (fiber ?? 0))),
      fat: pick('fat'),
      fiber,
      sugars: pick('sugars'),
      satFat: pick('satFat'),
      salt: sodium === null ? null : sodium * SALT_PER_SODIUM_MG,
      alcohol: pick('alcohol'),
    };
    const missing = CORE_NUTRIENT_KEYS.find((key) => key !== 'kcal' && partial[key] === null);
    if (missing) {
      skip(`sin ${missing}`);
      return [];
    }
    const macros = partial as Omit<Nutrients, 'kcal'>;
    const per100: Nutrients = { kcal: pick('energy') ?? atwaterKcal({ ...macros, kcal: 0 }), ...macros };
    if (ndbOf.get(fdcId)) ndb.add(ndbOf.get(fdcId)!);
    return [{ ref: foodRef('usda', fdcId), source: 'usda', dataset, nameEn: name, nameFr: null, per100, portions: portions.get(fdcId) ?? [] }];
  });
  return { foods, skipped, ndb };
}
