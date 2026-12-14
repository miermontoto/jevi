// curación revisada a mano: alias es/en (aliases.csv: ref,lang,alias; el primero de cada ref e idioma es el nombre
// que se muestra) y raciones (portions.csv: ref,label_es,label_en,grams; la primera es la de una unidad), solo para
// los alimentos habituales. cada alias da una clave exacta (aliasKey) que resuelve a un único alimento: dos alimentos
// con la misma paran el build. sin estado de cocción, el nombre va a lo que se pesa (carne, pescado, cereales, pasta,
// legumbres y verdura en crudo o seco, salvo lo que se compra ya cocinado); lo ambiguo (queso, tostada) no lleva
// alias y se elige entre candidatas (aliases.test.ts)
import { parseFoodRef, type FoodRef } from '@jevi/contracts';
import { readCsvRecords } from './csv.js';
import { aliasKey } from './schema.js';
import type { SourcePortion } from './types.js';

export const ALIAS_LANGS = ['es', 'en'] as const;
export type AliasLang = (typeof ALIAS_LANGS)[number];

export interface Curation {
  aliases: Map<FoodRef, Record<AliasLang, string[]>>;
  // clave exacta → su alimento
  keys: Map<string, FoodRef>;
  portions: Map<FoodRef, SourcePortion[]>;
}

const refOf = (raw: string | undefined, file: string, line: number): FoodRef => {
  const ref = raw?.trim() ?? '';
  if (!parseFoodRef(ref)) throw new Error(`${file}:${line}: referencia inválida "${ref}"`);
  return ref as FoodRef;
};

// la línea 1 es la cabecera
const FIRST_DATA_LINE = 2;

export function parseCuration(aliasesCsv: string, portionsCsv: string): Curation {
  const aliases = new Map<FoodRef, Record<AliasLang, string[]>>();
  const keys = new Map<string, FoodRef>();
  readCsvRecords(aliasesCsv).forEach((r, i) => {
    const ref = refOf(r.ref, 'aliases.csv', i + FIRST_DATA_LINE);
    const lang = r.lang?.trim() as AliasLang;
    const alias = r.alias?.trim() ?? '';
    const key = aliasKey(alias);
    if (!ALIAS_LANGS.includes(lang) || !key) throw new Error(`aliases.csv:${i + FIRST_DATA_LINE}: idioma o alias vacío`);
    const owner = keys.get(key);
    if (owner && owner !== ref) throw new Error(`aliases.csv:${i + FIRST_DATA_LINE}: "${alias}" ya es de ${owner} (clave "${key}")`);
    keys.set(key, ref);
    const entry = aliases.get(ref) ?? { es: [], en: [] };
    if (!entry[lang].includes(alias)) entry[lang].push(alias);
    aliases.set(ref, entry);
  });
  const portions = new Map<FoodRef, SourcePortion[]>();
  readCsvRecords(portionsCsv).forEach((r, i) => {
    const ref = refOf(r.ref, 'portions.csv', i + FIRST_DATA_LINE);
    const grams = Number(r.grams);
    if (!r.label_es?.trim() || !r.label_en?.trim() || !(grams > 0)) throw new Error(`portions.csv:${i + FIRST_DATA_LINE}: ración incompleta`);
    portions.set(ref, [...(portions.get(ref) ?? []), { labelEs: r.label_es.trim(), labelEn: r.label_en.trim(), grams }]);
  });
  return { aliases, keys, portions };
}
