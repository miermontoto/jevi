// forma de foods.sqlite y su consulta de texto: lo comparten el builder (que la escribe) y la api (que la abre solo
// lectura). food_fts es contentless (rowid = food.id) con unicode61 sin diacríticos: "platano" encuentra "plátano".
// food_alias lleva la clave exacta (aliasKey) de cada alias revisado: una clave, un alimento
export const FOODS_SCHEMA_VERSION = '2';
export const META_SCHEMA_VERSION = 'schema_version';
export const META_INPUTS_SHA256 = 'inputs_sha256';

// orden de precedencia dentro de los nacionales: ciqual > usda foundation > usda sr legacy
export const DATASETS = { ciqual: 0, usda_foundation: 1, usda_sr_legacy: 2 } as const;
export type Dataset = keyof typeof DATASETS;

export const FOODS_DDL = `
create table meta (key text primary key, value text not null) without rowid;
create table source (
  id text primary key,
  name text not null,
  publisher text not null,
  version text not null,
  homepage text not null,
  licence text not null,
  licence_url text not null,
  citation text not null,
  files_json text not null
) without rowid;
create table food (
  id integer primary key,
  ref text not null unique,
  source text not null,
  dataset text not null,
  rank integer not null,
  name_en text not null,
  name_fr text,
  label_es text,
  label_en text,
  aliased integer not null,
  kcal real not null,
  protein real not null,
  carbs real not null,
  fat real not null,
  fiber real,
  sugars real,
  sat_fat real,
  salt real,
  alcohol real
);
create table food_portion (
  food_id integer not null references food(id),
  seq integer not null,
  label_en text not null,
  label_es text,
  grams real not null,
  primary key (food_id, seq)
) without rowid;
create table food_alias (
  key text primary key,
  food_id integer not null references food(id)
) without rowid;
create virtual table food_fts using fts5(alias, name, content='', tokenize='unicode61 remove_diacritics 2');
`;

// un alias revisado pesa más que un nombre de la fuente
export const FTS_WEIGHTS = { alias: 10, name: 1 } as const;

const FOOD_COLUMNS = 'f.id, f.ref, f.source, f.name_en, f.label_es, f.label_en, f.kcal, f.protein, f.carbs, f.fat, f.fiber, f.sugars, f.sat_fat, f.salt, f.alcohol';

// parámetros con nombre: @match (toFtsQuery), @key (aliasKey) y @limit. primero el alias exacto, luego los alimentos
// con alias revisados (son los habituales), la fuente y bm25
export const FOOD_SEARCH_SQL = `
select ${FOOD_COLUMNS}
from food_fts join food f on f.id = food_fts.rowid
left join food_alias a on a.key = @key and a.food_id = f.id
where food_fts match @match
order by a.food_id is null, f.aliased desc, f.rank, bm25(food_fts, ${FTS_WEIGHTS.alias}, ${FTS_WEIGHTS.name})
limit @limit`;

// el alimento cuyo alias revisado tiene esa clave exacta
export const FOOD_BY_ALIAS_SQL = `select ${FOOD_COLUMNS} from food_alias a join food f on f.id = a.food_id where a.key = ?`;

const MAX_QUERY_TOKENS = 8;
const MAX_TOKEN_LENGTH = 40;
const TOKEN_RE = /[\p{L}\p{N}]+/gu;
const DIACRITICS_RE = /\p{M}/gu;
// palabras vacías es/en: con prefijo, "de"* exigiría una palabra que empiece por "de"
const STOPWORDS: ReadonlySet<string> = new Set([
  'a', 'al', 'con', 'de', 'del', 'e', 'el', 'en', 'la', 'las', 'lo', 'los', 'o', 'para', 'por', 'u', 'un', 'una', 'unas', 'unos', 'y',
  'an', 'and', 'for', 'in', 'of', 'or', 'the', 'with',
]);
// plural → singular a lo bruto (el prefijo hace el resto): limones → limon, tomatoes → tomato, huevos → huevo
const PLURAL_ES_AFTER: ReadonlySet<string> = new Set(['l', 'n', 'r', 'd', 'j']);
const MIN_PLURAL_LENGTH = 4;

export const fold = (text: string): string => text.normalize('NFD').replace(DIACRITICS_RE, '').toLowerCase();

function singular(token: string): string {
  if (token.length <= MIN_PLURAL_LENGTH || !token.endsWith('s') || token.endsWith('ss')) return token;
  if (token.endsWith('oes') || (token.endsWith('es') && PLURAL_ES_AFTER.has(token.at(-3)!))) return token.slice(0, -2);
  return token.slice(0, -1);
}

/** términos de búsqueda: sin acentos, en minúsculas, solo letras y dígitos, sin palabras vacías y en singular */
export function searchTerms(text: string): string[] {
  const tokens = (fold(text).match(TOKEN_RE) ?? []).map((token) => token.slice(0, MAX_TOKEN_LENGTH));
  const meaningful = tokens.filter((token) => !STOPWORDS.has(token));
  return [...new Set((meaningful.length ? meaningful : tokens).map(singular))].slice(0, MAX_QUERY_TOKENS);
}

/** clave exacta de un alias o de lo tecleado: sus términos en orden ("pollo, pechuga" = "pechuga de pollo") */
export const aliasKey = (text: string): string => searchTerms(text).sort().join(' ');

/** consulta fts5 segura (cada término entre comillas, con prefijo, todos obligatorios); null sin términos */
export function toFtsQuery(text: string): string | null {
  const terms = searchTerms(text);
  return terms.length ? terms.map((term) => `"${term}"*`).join(' ') : null;
}
