// entorno de los tests de comida y peso: db temporal, un foods.sqlite de juguete escrito con el builder de verdad
// (pollo y plátano de ciqual con alias, pollo de usda sin ellos, raciones) y open food facts falso
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FoodRef, Nutrients } from '@jevi/contracts';
import { parseCuration } from '@jevi/foods/curation';
import { writeFoodsDb } from '@jevi/foods/write';
import { closeDb } from '../db/connection.js';
import { installFakeOff } from './fake-off.js';

export const TEST_ORIGIN = 'https://jevi.test';

const per100 = (kcal: number, protein: number, carbs: number, fat: number, fiber: number | null = null): Nutrients => ({
  kcal,
  protein,
  carbs,
  fat,
  fiber,
  sugars: null,
  satFat: null,
  salt: null,
  alcohol: null,
});

export const FIXTURE_FOODS = {
  chicken: 'ciqual:36018',
  banana: 'ciqual:13005',
  usdaChicken: 'usda:171477',
} as const satisfies Record<string, FoodRef>;

const ALIASES = `ref,lang,alias
${FIXTURE_FOODS.chicken},es,"Pechuga de pollo, cruda"
${FIXTURE_FOODS.chicken},en,"Chicken breast, raw"
${FIXTURE_FOODS.banana},es,Plátano
${FIXTURE_FOODS.banana},es,banana
`;
const PORTIONS = `ref,label_es,label_en,grams
${FIXTURE_FOODS.banana},1 plátano mediano,1 medium banana,120
`;

export function nutritionTestEnv(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const foodsPath = join(dir, 'foods.sqlite');
  writeFoodsDb(foodsPath, {
    foods: [
      { ref: FIXTURE_FOODS.chicken, source: 'ciqual', dataset: 'ciqual', nameEn: 'Chicken, breast, without skin, raw', nameFr: 'Poulet, filet, sans peau, cru', per100: per100(121, 23.2, 0, 2.96), portions: [] },
      { ref: FIXTURE_FOODS.banana, source: 'ciqual', dataset: 'ciqual', nameEn: 'Banana, pulp, raw', nameFr: 'Banane, pulpe, crue', per100: per100(90.5, 1.06, 19.7, 0.25, 2.7), portions: [] },
      {
        ref: FIXTURE_FOODS.usdaChicken,
        source: 'usda',
        dataset: 'usda_sr_legacy',
        nameEn: 'Chicken, broilers or fryers, breast, meat only, raw',
        nameFr: null,
        per100: per100(120, 22.5, 0, 2.62),
        portions: [{ labelEn: '1 breast, bone and skin removed', labelEs: null, grams: 118 }],
      },
    ],
    sources: [],
    curation: parseCuration(ALIASES, PORTIONS),
    inputsSha256: 'fixture',
  });
  Object.assign(process.env, { DATABASE_PATH: join(dir, 'jevi.db'), FOODS_DB_PATH: foodsPath, MEDIA_DIR: join(dir, 'media'), PUBLIC_BASE_URL: TEST_ORIGIN });
  const off = installFakeOff();
  return {
    off,
    cleanup: () => {
      off.restore();
      closeDb();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** producto de off con nutrición por 100 g (claves _100g, energía en kcal y kj como off) */
export const offProduct = (name: string, kcal: number, protein: number, carbs: number, fat: number, extra: Record<string, unknown> = {}) => ({
  product_name: name,
  brands: 'Marca, Otra',
  serving_quantity: 30,
  nutriments: { 'energy-kcal_100g': kcal, energy_100g: kcal * 4.184, proteins_100g: protein, carbohydrates_100g: carbs, fat_100g: fat, sodium_100g: 0.4, ...extra },
});
