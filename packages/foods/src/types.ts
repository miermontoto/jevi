// fila normalizada de un dataset: nutrientes por 100 g con hidratos disponibles (ue) y raciones en gramos
import type { FoodRef, FoodSource, Nutrients } from '@jevi/contracts';
import type { Dataset } from './schema.js';

export interface SourcePortion {
  labelEn: string;
  labelEs: string | null;
  grams: number;
}

export interface FoodRow {
  ref: FoodRef;
  source: Extract<FoodSource, 'ciqual' | 'usda'>;
  dataset: Dataset;
  nameEn: string;
  nameFr: string | null;
  per100: Nutrients;
  portions: SourcePortion[];
}

// lo que se descarta de un dataset y por qué (sale en el resumen del build)
export interface ParseResult {
  foods: FoodRow[];
  skipped: Record<string, number>;
}
