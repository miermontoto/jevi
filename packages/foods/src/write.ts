// escribe foods.sqlite de una pasada: alimentos normalizados, raciones (las revisadas primero), fts con alias y
// nombres, la clave exacta de cada alias y la procedencia de cada dataset para la página de licencias. a un .tmp y rename: quien lo tenga abierto
// sigue con el anterior. falla si un alias o una ración apuntan a un alimento que no está
import Database from 'better-sqlite3';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { DATASETS, FOODS_DDL, FOODS_SCHEMA_VERSION, META_INPUTS_SHA256, META_SCHEMA_VERSION } from './schema.js';
import type { Curation } from './curation.js';
import type { SourceMeta } from './sources.js';
import type { FoodRow } from './types.js';

export interface FoodsDbInput {
  foods: readonly FoodRow[];
  sources: readonly Omit<SourceMeta, 'minFoods'>[];
  curation: Curation;
  inputsSha256: string;
}

const TMP_SUFFIX = '.tmp';
const FTS_SEPARATOR = ' | ';

export function writeFoodsDb(path: string, { foods, sources, curation, inputsSha256 }: FoodsDbInput): { foods: number; aliased: number; portions: number } {
  const known = new Set(foods.map((food) => food.ref));
  const dangling = [...curation.aliases.keys(), ...curation.portions.keys()].filter((ref) => !known.has(ref));
  if (dangling.length) throw new Error(`curación sobre alimentos que no están: ${[...new Set(dangling)].join(', ')}`);

  const tmp = `${path}${TMP_SUFFIX}`;
  mkdirSync(dirname(path), { recursive: true });
  rmSync(tmp, { force: true });
  const db = new Database(tmp);
  let portionCount = 0;
  try {
    db.exec(FOODS_DDL);
    const meta = db.prepare('insert into meta (key, value) values (?, ?)');
    const source = db.prepare(
      'insert into source (id, name, publisher, version, homepage, licence, licence_url, citation, files_json) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const food = db.prepare(
      `insert into food (id, ref, source, dataset, rank, name_en, name_fr, label_es, label_en, aliased, kcal, protein, carbs, fat, fiber, sugars, sat_fat, salt, alcohol)
       values (@id, @ref, @source, @dataset, @rank, @nameEn, @nameFr, @labelEs, @labelEn, @aliased, @kcal, @protein, @carbs, @fat, @fiber, @sugars, @satFat, @salt, @alcohol)`,
    );
    const portion = db.prepare('insert into food_portion (food_id, seq, label_en, label_es, grams) values (?, ?, ?, ?, ?)');
    const fts = db.prepare('insert into food_fts (rowid, alias, name) values (?, ?, ?)');
    const alias = db.prepare('insert into food_alias (key, food_id) values (?, ?)');
    const ids = new Map<string, number>();
    db.transaction(() => {
      meta.run(META_SCHEMA_VERSION, FOODS_SCHEMA_VERSION);
      meta.run(META_INPUTS_SHA256, inputsSha256);
      sources.forEach((s) => source.run(s.id, s.name, s.publisher, s.version, s.homepage, s.licence, s.licenceUrl, s.citation, JSON.stringify(s.files)));
      foods.forEach((row, i) => {
        const id = i + 1;
        ids.set(row.ref, id);
        const aliases = curation.aliases.get(row.ref);
        food.run({
          id,
          ref: row.ref,
          source: row.source,
          dataset: row.dataset,
          rank: DATASETS[row.dataset],
          nameEn: row.nameEn,
          nameFr: row.nameFr,
          labelEs: aliases?.es[0] ?? null,
          labelEn: aliases?.en[0] ?? null,
          aliased: aliases ? 1 : 0,
          ...row.per100,
        });
        [...(curation.portions.get(row.ref) ?? []), ...row.portions].forEach((p, seq) => {
          portion.run(id, seq, p.labelEn, p.labelEs, p.grams);
          portionCount += 1;
        });
        fts.run(id, aliases ? [...aliases.es, ...aliases.en].join(FTS_SEPARATOR) : '', [row.nameEn, row.nameFr].filter(Boolean).join(FTS_SEPARATOR));
      });
      curation.keys.forEach((ref, key) => alias.run(key, ids.get(ref)));
    })();
    db.exec("insert into food_fts (food_fts) values ('optimize')");
    db.exec('vacuum');
  } finally {
    db.close();
  }
  renameSync(tmp, path);
  return { foods: foods.length, aliased: curation.aliases.size, portions: portionCount };
}
