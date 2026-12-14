// ciqual 2025 (anses): alim.xml (alimentos, nombres fr/en) y compo.xml (una fila por alimento y constituyente). las
// teneurs llevan coma decimal; "-" es dato ausente, "traces" y "< x" (bajo el límite de cuantificación) cuentan 0.
// ciqual ya da los hidratos disponibles (31000) y la energía del reglamento ue (328); sin energía pero con sus macros,
// la ue de esos macros (es como ciqual la calcula)
import { atwaterKcal, CORE_NUTRIENT_KEYS, foodRef, type Nutrients } from '@jevi/contracts';
import type { FoodRow, ParseResult } from './types.js';

// constituyentes por nutriente, el primero que haya gana
const CONSTITUENTS: Readonly<Record<keyof Nutrients, readonly string[]>> = {
  kcal: ['328', '333'],
  protein: ['25000', '25003'],
  carbs: ['31000'],
  fat: ['40000'],
  fiber: ['34100'],
  sugars: ['32000'],
  satFat: ['40302'],
  salt: ['10004'],
  alcohol: ['60000'],
};
const WANTED: ReadonlySet<string> = new Set(Object.values(CONSTITUENTS).flat());
const MISSING = '-';
const TRACES = 'traces';
const BELOW_LOQ = '<';
const FIELD_RE = /<(\w+)>\s*([^<]*?)\s*<\/\1>/g;
const ENTITIES: Readonly<Record<string, string>> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
const ENTITY_RE = /&(?:amp|lt|gt|quot|apos);/g;

const decode = (text: string): string => text.replace(ENTITY_RE, (entity) => ENTITIES[entity]!);

// cada <tag>…</tag> del xml como un registro plano
const records = (xml: string, tag: string): Record<string, string>[] =>
  xml
    .split(`<${tag}>`)
    .slice(1)
    .map((chunk) => Object.fromEntries([...chunk.matchAll(FIELD_RE)].map((m) => [m[1]!, decode(m[2]!)])));

export function parseTeneur(raw: string | undefined): number | null {
  const value = raw?.trim().toLowerCase() ?? '';
  if (!value || value === MISSING) return null;
  if (value === TRACES || value.startsWith(BELOW_LOQ)) return 0;
  const n = Number(value.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

export function parseCiqual(alimXml: string, compoXml: string): ParseResult {
  const values = new Map<string, Map<string, number | null>>();
  records(compoXml, 'COMPO')
    .filter((r) => WANTED.has(r.const_code ?? ''))
    .forEach((r) => {
      const byConst = values.get(r.alim_code!) ?? new Map<string, number | null>();
      byConst.set(r.const_code!, parseTeneur(r.teneur));
      values.set(r.alim_code!, byConst);
    });

  const skipped: Record<string, number> = {};
  const foods = records(alimXml, 'ALIM').flatMap((alim): FoodRow[] => {
    const byConst = values.get(alim.alim_code ?? '');
    const pick = (key: keyof Nutrients) => CONSTITUENTS[key].map((code) => byConst?.get(code) ?? null).find((v) => v !== null) ?? null;
    const per100 = Object.fromEntries(Object.keys(CONSTITUENTS).map((key) => [key, pick(key as keyof Nutrients)])) as Record<keyof Nutrients, number | null>;
    const missing = CORE_NUTRIENT_KEYS.find((key) => key !== 'kcal' && per100[key] === null);
    per100.kcal ??= missing ? null : atwaterKcal({ ...(per100 as Nutrients), kcal: 0 });
    if (missing || !alim.alim_nom_eng) {
      skipped[`sin ${missing ?? 'nombre'}`] = (skipped[`sin ${missing ?? 'nombre'}`] ?? 0) + 1;
      return [];
    }
    return [
      {
        ref: foodRef('ciqual', alim.alim_code!),
        source: 'ciqual',
        dataset: 'ciqual',
        nameEn: alim.alim_nom_eng,
        nameFr: alim.alim_nom_fr || null,
        per100: per100 as Nutrients,
        portions: [],
      },
    ];
  });
  return { foods, skipped };
}
