// regresión de la revisión de alias (aliases.csv, portions.csv): los alimentos habituales resuelven a su alimento con el
// nombre de cada día en español y en inglés (singular o plural, con o sin acentos ni palabras vacías), cada alimento
// revisado tiene nombre en los dos idiomas y lo ambiguo sigue sin alias para que el titular elija
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { FoodRef } from '@jevi/contracts';
import { ALIAS_LANGS, parseCuration } from './curation.js';
import { aliasKey } from './schema.js';

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const curation = parseCuration(read('aliases.csv'), read('portions.csv'));
const resolve = (name: string): FoodRef | null => curation.keys.get(aliasKey(name)) ?? null;

// sin estado de cocción, lo que se pesa: carne, pescado, cereales, pasta, legumbres y verdura en crudo o seco
const TOP_FOODS: Readonly<Record<FoodRef, readonly string[]>> = {
  'ciqual:22000': ['huevo', 'huevos', 'egg', 'eggs'],
  'usda:173423': ['huevo frito', 'huevos fritos', 'fried egg'],
  'ciqual:22010': ['huevo duro', 'huevo cocido', 'boiled egg'],
  'ciqual:22502': ['huevos revueltos', 'scrambled eggs'],
  'ciqual:22001': ['claras', 'claras de huevo', 'egg whites'],
  'ciqual:9100': ['arroz', 'arroz blanco', 'rice', 'white rice'],
  'ciqual:9104': ['arroz cocido', 'arroz hervido', 'cooked rice'],
  'ciqual:9102': ['arroz integral', 'brown rice'],
  'ciqual:9810': ['pasta', 'macarrones', 'espaguetis', 'spaghetti'],
  'ciqual:9811': ['pasta cocida', 'cooked pasta'],
  'ciqual:36017': ['pollo', 'pechuga', 'pechuga de pollo', 'chicken', 'chicken breast'],
  'ciqual:36018': ['pollo a la plancha', 'pechuga a la plancha', 'grilled chicken'],
  'ciqual:36304': ['pavo', 'pechuga de pavo', 'turkey'],
  'ciqual:28964': ['fiambre de pavo', 'pavo en lonchas', 'sliced turkey'],
  'ciqual:6206': ['ternera', 'filete de ternera', 'beef', 'steak'],
  'ciqual:6254': ['carne picada', 'ground beef', 'minced beef'],
  'ciqual:28480': ['cerdo', 'lomo', 'lomo de cerdo', 'pork', 'pork loin'],
  'ciqual:28845': ['jamón', 'jamon serrano', 'serrano ham'],
  'ciqual:28900': ['jamón york', 'jamón de york', 'jamón cocido', 'ham'],
  'ciqual:28502': ['bacon', 'beicon'],
  'ciqual:26039': ['atún', 'lata de atún', 'tuna', 'canned tuna'],
  'ciqual:26036': ['salmón', 'salmon'],
  'ciqual:26044': ['merluza', 'hake'],
  'ciqual:10021': ['gambas', 'langostinos', 'shrimp', 'prawns'],
  'usda:173180': ['proteína', 'proteína en polvo', 'whey', 'protein powder'],
  'ciqual:19033': ['leche', 'leche semidesnatada', 'milk'],
  'ciqual:19016': ['leche entera', 'whole milk'],
  'ciqual:19050': ['leche desnatada', 'skim milk'],
  'ciqual:19600': ['yogur', 'yogures', 'un yogur', 'yogurt', 'plain yogurt'],
  'ciqual:19860': ['yogur griego', 'greek yogurt'],
  'ciqual:16400': ['mantequilla', 'butter'],
  'ciqual:7001': ['pan', 'barra de pan', 'baguette'],
  'usda:2758993': ['pan de molde', 'bread', 'white bread'],
  'ciqual:32140': ['avena', 'copos de avena', 'oats', 'oatmeal'],
  'ciqual:32005': ['cereales', 'corn flakes', 'cereal'],
  'ciqual:4008': ['patata', 'patatas', 'potato', 'potatoes'],
  'ciqual:4032': ['patatas fritas', 'fries'],
  'ciqual:4101': ['boniato', 'batata', 'sweet potato'],
  'ciqual:20359': ['lentejas', 'lentils'],
  'ciqual:20516': ['garbanzos', 'chickpeas'],
  'ciqual:20532': ['garbanzos de bote', 'canned chickpeas'],
  'ciqual:13005': ['plátano', 'plátanos', 'platano', 'banana', 'bananas'],
  'ciqual:13039': ['manzana', 'manzanas', 'apple', 'apples'],
  'ciqual:13034': ['naranja', 'naranjas', 'orange'],
  'ciqual:13014': ['fresas', 'strawberries', 'strawberry'],
  'ciqual:13004': ['aguacate', 'avocado'],
  'ciqual:20385': ['tomate', 'tomates', 'tomato', 'tomatoes'],
  'ciqual:20031': ['lechuga', 'lettuce'],
  'ciqual:25604': ['ensalada', 'salad'],
  'ciqual:20059': ['espinacas', 'spinach'],
  'ciqual:20057': ['brócoli', 'broccoli'],
  'ciqual:20009': ['zanahoria', 'zanahorias', 'carrot', 'carrots'],
  'ciqual:20034': ['cebolla', 'onion'],
  'ciqual:20056': ['champiñones', 'mushrooms'],
  'ciqual:17270': ['aceite', 'aceite de oliva', 'AOVE', 'olive oil'],
  'ciqual:15000': ['almendras', 'almonds'],
  'ciqual:15005': ['nueces', 'nuez', 'walnuts'],
  'usda:170585': ['frutos secos', 'nuts', 'mixed nuts'],
  'ciqual:15202': ['crema de cacahuete', 'mantequilla de cacahuete', 'peanut butter'],
  'ciqual:18071': ['café', 'café solo', 'coffee', 'espresso'],
  'ciqual:18151': ['café con leche', 'cortado', 'latte'],
  'ciqual:18020': ['té', 'tea'],
  'ciqual:18066': ['agua', 'water'],
  'ciqual:5001': ['cerveza', 'caña', 'beer'],
  'ciqual:5214': ['vino', 'vino tinto', 'wine', 'red wine'],
  'ciqual:18018': ['coca cola', 'coca-cola', 'coke'],
  'ciqual:2013': ['zumo', 'zumo de naranja', 'orange juice'],
  'ciqual:31004': ['chocolate', 'chocolate con leche', 'milk chocolate'],
  'ciqual:31008': ['miel', 'honey'],
  'ciqual:31016': ['azúcar', 'sugar'],
  'ciqual:24001': ['galletas', 'galletas maría', 'cookies', 'biscuits'],
  'ciqual:22510': ['tortilla', 'tortilla de patatas', 'tortilla española'],
  'ciqual:25516': ['pizza'],
  'ciqual:25413': ['hamburguesa', 'burger'],
};

// sin un alimento que las represente a todas: el parser las deja para que el titular elija entre las candidatas
const AMBIGUOUS = ['queso', 'cheese', 'tostada', 'toast', 'filete', 'carne', 'pescado', 'fish', 'fruta', 'nata', 'refresco'];

test('los alimentos habituales resuelven a su alimento con el nombre de cada día, en español y en inglés', () => {
  const wrong = Object.entries(TOP_FOODS).flatMap(([ref, names]) => names.filter((name) => resolve(name) !== ref).map((name) => `${name} → ${resolve(name)} (≠ ${ref})`));
  assert.deepEqual(wrong, []);
});

test('lo ambiguo no tiene alias: se elige entre candidatas', () => {
  assert.deepEqual(AMBIGUOUS.filter((name) => resolve(name) !== null), []);
});

test('cada alimento revisado tiene nombre en los dos idiomas y raciones con etiqueta en los dos', () => {
  assert.deepEqual([...curation.aliases].filter(([, names]) => ALIAS_LANGS.some((lang) => !names[lang].length)).map(([ref]) => ref), []);
  assert.ok(curation.aliases.size >= Object.keys(TOP_FOODS).length);
  assert.ok([...curation.portions.values()].flat().every((portion) => portion.labelEs && portion.labelEn && portion.grams > 0));
});
