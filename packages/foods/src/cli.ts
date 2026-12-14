// build de foods.sqlite: descarga (o toma de la caché) los datasets fijados en sources.json, los normaliza, aplica
// la curación revisada y escribe la base. uso: pnpm foods:build [--out <ruta>] [--cache <dir>]
// por defecto escribe en packages/api/data/foods.sqlite, donde la api la busca en dev
import { statSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { unzipSync } from 'fflate';
import { atwaterCheck } from '@jevi/contracts';
import { parseCiqual } from './ciqual.js';
import { parseCuration } from './curation.js';
import { fetchSourceFile, readManifest, sha256, type SourceMeta } from './sources.js';
import { parseUsda, USDA_FILES, type UsdaFile } from './usda.js';
import { writeFoodsDb } from './write.js';
import type { Dataset } from './schema.js';
import type { ParseResult } from './types.js';

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = resolve(PACKAGE_DIR, 'sources.json');
const ALIASES = resolve(PACKAGE_DIR, 'aliases.csv');
const PORTIONS = resolve(PACKAGE_DIR, 'portions.csv');
const DEFAULT_OUT = resolve(PACKAGE_DIR, '../api/data/foods.sqlite');
const DEFAULT_CACHE = resolve(PACKAGE_DIR, '.cache');
const BYTES_PER_MB = 1024 * 1024;
const utf8 = new TextDecoder();

const { values: args } = parseArgs({ options: { out: { type: 'string' }, cache: { type: 'string' } } });
const out = resolve(args.out ?? DEFAULT_OUT);
const cacheDir = resolve(args.cache ?? DEFAULT_CACHE);
const sources = readManifest(MANIFEST);
const sourceOf = (id: Dataset): SourceMeta => sources.find((s) => s.id === id) ?? (() => { throw new Error(`sources.json sin ${id}`); })();

const files = async (id: Dataset) => Promise.all(sourceOf(id).files.map(async (file) => [file.name, await fetchSourceFile(sourceOf(id), file, cacheDir)] as const));

// los csv de un zip de usda, por nombre de fichero (vienen dentro de una carpeta con la versión)
const usdaFiles = (zip: Uint8Array): Map<UsdaFile, string> =>
  new Map(
    Object.entries(unzipSync(zip, { filter: (entry) => (USDA_FILES as readonly string[]).includes(basename(entry.name)) })).map(([name, bytes]) => [
      basename(name) as UsdaFile,
      utf8.decode(bytes),
    ]),
  );

const ciqualFiles = new Map(await files('ciqual'));
const ciqual = parseCiqual(utf8.decode(ciqualFiles.get('alim.xml')), utf8.decode(ciqualFiles.get('compo.xml')));
const [[, foundationZip]] = await files('usda_foundation');
const foundation = parseUsda(usdaFiles(foundationZip!), 'usda_foundation');
const [[, srZip]] = await files('usda_sr_legacy');
const srLegacy = parseUsda(usdaFiles(srZip!), 'usda_sr_legacy', foundation.ndb);

const results: Record<Dataset, ParseResult> = { ciqual, usda_foundation: foundation, usda_sr_legacy: srLegacy };
Object.entries(results).forEach(([id, result]) => {
  const { minFoods } = sourceOf(id as Dataset);
  if (result.foods.length < minFoods) throw new Error(`${id}: ${result.foods.length} alimentos (< ${minFoods}): ¿cambió el formato?`);
});

const aliasesCsv = readFileSync(ALIASES, 'utf8');
const portionsCsv = readFileSync(PORTIONS, 'utf8');
const curation = parseCuration(aliasesCsv, portionsCsv);
const foods = Object.values(results).flatMap((result) => result.foods);
const inputsSha256 = sha256([readFileSync(MANIFEST, 'utf8'), aliasesCsv, portionsCsv].join('\0'));
const written = writeFoodsDb(out, { foods, sources: sources.map(({ minFoods: _min, ...meta }) => meta), curation, inputsSha256 });

Object.entries(results).forEach(([id, result]) => {
  const warned = result.foods.filter((food) => atwaterCheck(food.per100).warn).length;
  console.log(`${id}: ${result.foods.length} alimentos, ${warned} con aviso atwater-ue, descartados ${JSON.stringify(result.skipped)}`);
});
console.log(`${out}: ${written.foods} alimentos, ${written.aliased} con alias, ${written.portions} raciones, ${(statSync(out).size / BYTES_PER_MB).toFixed(1)} MB`);
