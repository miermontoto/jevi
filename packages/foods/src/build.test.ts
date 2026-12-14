// del dataset a la búsqueda: ciqual y usda con sus rarezas (coma decimal, trazas, hidratos by difference, mismo NDB en
// foundation y sr legacy), curación con referencias colgantes, y la consulta fts sin acentos, con plurales y
// palabras vacías
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import Database from 'better-sqlite3';
import { forEachCsvRow } from './csv.js';
import { parseCiqual, parseTeneur } from './ciqual.js';
import { parseCuration } from './curation.js';
import { aliasKey, FOOD_BY_ALIAS_SQL, FOOD_SEARCH_SQL, toFtsQuery } from './schema.js';
import { parseUsda, type UsdaFile } from './usda.js';
import { writeFoodsDb } from './write.js';

const dir = mkdtempSync(join(tmpdir(), 'jevi-foods-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const alim = (code: string, fr: string, en: string) =>
  `<ALIM><alim_code> ${code} </alim_code><alim_nom_fr> ${fr} </alim_nom_fr><alim_nom_eng> ${en} </alim_nom_eng><alim_nom_sci missing=" " /></ALIM>`;
const compo = (code: string, constCode: string, teneur: string) =>
  `<COMPO><alim_code> ${code} </alim_code><const_code> ${constCode} </const_code><teneur> ${teneur} </teneur><min missing=" " /></COMPO>`;

const ALIM_XML = `<?xml version="1.0"?><TABLE>${[
  alim('13005', 'Banane, pulpe, crue', 'Banana, pulp, raw'),
  alim('36018', 'Poulet, filet, sans peau, cru', 'Chicken, breast, without skin, raw'),
  alim('11999', 'Sel', 'Salt'),
  alim('20000', 'Feta', 'Feta &amp; co'),
].join('')}</TABLE>`;
const COMPO_XML = `<TABLE>${[
  compo('13005', '328', '90,5'),
  compo('13005', '25000', '1,06'),
  compo('13005', '31000', '19,7'),
  compo('13005', '40000', '&lt; 0,5'),
  compo('13005', '34100', 'traces'),
  compo('36018', '328', '121'),
  compo('36018', '25000', '23,2'),
  compo('36018', '31000', '0'),
  compo('36018', '40000', '2,96'),
  compo('11999', '328', '0'),
  compo('11999', '25000', '-'),
  compo('20000', '328', '-'),
  compo('20000', '25000', '14'),
  compo('20000', '31000', '1'),
  compo('20000', '40000', '20'),
].join('')}</TABLE>`;

const csv = (rows: string[][]) => rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\r\n');
const usdaFiles = (list: UsdaFile, ids: [string, string, string][], nutrients: [string, string, string][]) =>
  new Map<UsdaFile, string>([
    [list, csv([['fdc_id', 'NDB_number'], ...ids.map(([fdc, ndb]) => [fdc, ndb])])],
    ['food.csv', csv([['fdc_id', 'data_type', 'description'], ...ids.map(([fdc, , name]) => [fdc, 'x', name])])],
    ['food_nutrient.csv', csv([['id', 'fdc_id', 'nutrient_id', 'amount'], ...nutrients.map(([fdc, id, amount], i) => [String(i), fdc, id, amount])])],
    ['measure_unit.csv', csv([['id', 'name'], ['1000', 'cup'], ['1121', 'RACC'], ['9999', 'undetermined']])],
    [
      'food_portion.csv',
      csv([
        ['id', 'fdc_id', 'amount', 'measure_unit_id', 'portion_description', 'modifier', 'gram_weight'],
        ['1', '900', '1', '9999', '', 'cup, chopped', '140'],
        ['2', '900', '1', '1121', '', '', '85'],
        ['3', '900', '2.0', '1000', '', '', '280'],
      ]),
    ],
  ]);

test('csv: comillas, comas y saltos de línea dentro de un campo, crlf', () => {
  const rows: string[][] = [];
  forEachCsvRow('a,"b, c","d ""e""\nf"\r\n1,2,3\r\n', (cells) => rows.push(cells));
  assert.deepEqual(rows, [
    ['a', 'b, c', 'd "e"\nf'],
    ['1', '2', '3'],
  ]);
});

test('ciqual: coma decimal, trazas y < cuentan 0, "-" falta; sin energía se calcula de sus macros', () => {
  assert.equal(parseTeneur(' 12,5 '), 12.5);
  assert.equal(parseTeneur('traces'), 0);
  assert.equal(parseTeneur('< 0,5'), 0);
  assert.equal(parseTeneur('-'), null);
  const { foods, skipped } = parseCiqual(ALIM_XML, COMPO_XML);
  assert.deepEqual(
    foods.map((f) => f.ref),
    ['ciqual:13005', 'ciqual:36018', 'ciqual:20000'],
  );
  assert.deepEqual(skipped, { 'sin protein': 1 });
  const banana = foods[0]!.per100;
  assert.deepEqual([banana.kcal, banana.protein, banana.carbs, banana.fat, banana.fiber, banana.salt], [90.5, 1.06, 19.7, 0, 0, null]);
  assert.equal(foods[2]!.per100.kcal, 4 * 14 + 4 * 1 + 9 * 20);
  assert.equal(foods[2]!.nameEn, 'Feta & co');
});

test('usda: hidratos disponibles, sal del sodio, raciones legibles y fuera los de foundation repetidos en sr legacy', () => {
  const foundation = parseUsda(
    usdaFiles('foundation_food.csv', [['900', '11090', 'Broccoli, raw']], [['900', '2048', '39'], ['900', '1003', '2.57'], ['900', '1004', '0.34'], ['900', '1005', '6.29'], ['900', '1079', '2.4'], ['900', '1093', '36']]),
    'usda_foundation',
  );
  const broccoli = foundation.foods[0]!;
  assert.equal(broccoli.per100.kcal, 39);
  assert.ok(Math.abs(broccoli.per100.carbs - 3.89) < 1e-9);
  assert.ok(Math.abs(broccoli.per100.salt! - 0.09) < 1e-9);
  assert.deepEqual(broccoli.portions.map((p) => [p.labelEn, p.grams]), [['1 cup, chopped', 140], ['2 cup', 280]]);
  assert.deepEqual([...foundation.ndb], ['11090']);

  const sr = parseUsda(
    usdaFiles(
      'sr_legacy_food.csv',
      [['800', '11090', 'Broccoli, raw'], ['801', '1123', 'Egg, whole, raw'], ['802', '1', 'Mystery']],
      [['801', '1008', '143'], ['801', '1003', '12.6'], ['801', '1004', '9.5'], ['801', '1050', '0.7'], ['802', '1003', '1']],
    ),
    'usda_sr_legacy',
    foundation.ndb,
  );
  assert.deepEqual(sr.foods.map((f) => f.ref), ['usda:801']);
  assert.equal(sr.foods[0]!.per100.carbs, 0.7, 'by summation antes que by difference');
  assert.deepEqual(sr.skipped, { 'ya en foundation (mismo NDB)': 1, 'sin carbs': 1 });
});

test('curación: el primer alias es el nombre; referencias inválidas o colgantes paran el build', () => {
  const curation = parseCuration('ref,lang,alias\nciqual:13005,es,Plátano\nciqual:13005,es,banana\nciqual:13005,en,Banana\n', 'ref,label_es,label_en,grams\nciqual:13005,1 plátano mediano,1 medium banana,120\n');
  assert.deepEqual(curation.aliases.get('ciqual:13005'), { es: ['Plátano', 'banana'], en: ['Banana'] });
  assert.throws(() => parseCuration('ref,lang,alias\nbedca:1,es,x\n', 'ref,label_es,label_en,grams\n'), /aliases.csv:2/);
  assert.throws(() => parseCuration('ref,lang,alias\nciqual:13005,es,banana\nciqual:13004,en,Bananas\n', 'ref,label_es,label_en,grams\n'), /aliases.csv:3: "Bananas" ya es de ciqual:13005/);
  assert.equal(curation.keys.get('platano'), 'ciqual:13005', 'una clave por alias, plegada y en singular');
  assert.throws(() => parseCuration('ref,lang,alias\n', 'ref,label_es,label_en,grams\nciqual:1,a,b,0\n'), /portions.csv:2/);
  const { foods } = parseCiqual(ALIM_XML, COMPO_XML);
  const dangling = parseCuration('ref,lang,alias\nciqual:99999,es,Nada\n', 'ref,label_es,label_en,grams\n');
  assert.throws(() => writeFoodsDb(join(dir, 'dangling.sqlite'), { foods, sources: [], curation: dangling, inputsSha256: 'x' }), /ciqual:99999/);
});

test('búsqueda fts: sin acentos, plurales, palabras vacías y alias antes que nombres', () => {
  assert.equal(toFtsQuery('Pechuga de pollo'), '"pechuga"* "pollo"*');
  assert.equal(toFtsQuery('PLÁTANOS'), '"platano"*');
  assert.equal(toFtsQuery('limones'), '"limon"*');
  assert.equal(toFtsQuery('tomatoes'), '"tomato"*');
  assert.equal(toFtsQuery('de'), '"de"*', 'solo palabras vacías: se buscan tal cual');
  assert.equal(toFtsQuery('" OR *'), '"or"*', 'un operador fts entra como término literal');
  assert.equal(toFtsQuery('"*()-'), null);

  const path = join(dir, 'foods.sqlite');
  const { foods } = parseCiqual(ALIM_XML, COMPO_XML);
  // la feta con "pollo pollo" gana en bm25; "pollo" a secas es alias exacto de la pechuga y va primero
  const curation = parseCuration(
    'ref,lang,alias\nciqual:13005,es,Plátano\nciqual:36018,es,"Pechuga de pollo, cruda"\nciqual:36018,en,"Chicken breast, raw"\nciqual:36018,es,pollo\nciqual:20000,es,pollo pollo feta\n',
    'ref,label_es,label_en,grams\n',
  );
  const written = writeFoodsDb(path, { foods, sources: [], curation, inputsSha256: 'x' });
  assert.deepEqual(written, { foods: 3, aliased: 3, portions: 0 });
  const db = new Database(path, { readonly: true });
  const search = (q: string) =>
    db
      .prepare<[{ match: string; key: string; limit: number }], { ref: string }>(FOOD_SEARCH_SQL)
      .all({ match: toFtsQuery(q)!, key: aliasKey(q), limit: 5 })
      .map((r) => r.ref);
  assert.deepEqual(search('platano'), ['ciqual:13005']);
  assert.deepEqual(search('pechuga de pollo'), ['ciqual:36018']);
  assert.deepEqual(search('chicken breast'), ['ciqual:36018']);
  assert.deepEqual(search('poulet'), ['ciqual:36018'], 'el nombre francés también se indexa');
  assert.deepEqual(search('pollo'), ['ciqual:36018', 'ciqual:20000'], 'el alias exacto antes que bm25');
  assert.deepEqual(search('feta'), ['ciqual:20000']);
  const exact = (q: string) => db.prepare<[string], { ref: string }>(FOOD_BY_ALIAS_SQL).get(aliasKey(q))?.ref ?? null;
  assert.equal(exact('pollo, pechuga de, cruda'), 'ciqual:36018', 'la clave no depende del orden ni de las palabras vacías');
  assert.equal(exact('pechuga'), null, 'un alias exacto, no un prefijo');
  db.close();
});
