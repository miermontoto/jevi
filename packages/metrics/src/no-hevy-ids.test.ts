// trinquete: los goldens y los tests son de datos sintéticos, nunca de un historial real de hevy. falla si algún
// fixture, test o salida del generador trae uuids (ids de entreno o rutina de hevy), ids de plantilla de hevy (8 hex
// en mayúsculas) o enlaces a hevy; y cada id del generador lleva el prefijo sintético
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { SYNTHETIC_PREFIX, syntheticHistory } from './synthetic.js';

const SRC = dirname(fileURLToPath(import.meta.url));
const SCANNED = /\.(?:test\.ts|json)$/;
const HEVY_IDS = [
  { re: /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, what: 'uuid' },
  { re: /(?<![\w-])(?=\d*[A-F])[0-9A-F]{8}(?![\w-])/, what: 'id de plantilla de hevy' },
  { re: /["'`.][0-9]{8}["'`]/, what: 'id de plantilla de hevy (solo dígitos)' },
  { re: /hevy(?:app)?\.com\/(?:workout|routine|user|exercise)/i, what: 'enlace a hevy' },
] as const;

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : SCANNED.test(d.name) ? [join(dir, d.name)] : []));
const leaks = (text: string) => HEVY_IDS.filter(({ re }) => re.test(text)).map(({ what }) => what);

test('los patrones reconocen ids de hevy de verdad', () => {
  // armados en tiempo de ejecución para que este fichero no los contenga
  const uuid = ['3fa85f64', '5717', '4562', 'b3fc', '2c963f66afa6'].join('-');
  const template = ['D04A', 'C939'].join('');
  assert.deepEqual(leaks(`"id": "${uuid}"`), ['uuid']);
  assert.deepEqual(leaks(`exercise.${template}`), ['id de plantilla de hevy']);
  assert.deepEqual(leaks(`"${['0731', '2205'].join('')}"`), ['id de plantilla de hevy (solo dígitos)']);
  assert.deepEqual(leaks(`https://hevy.com/${'workout'}/abc`), ['enlace a hevy']);
  assert.deepEqual(leaks('"hash": "3b1f0c9e", "startMs": 1788739200000, 0x428a2f98, "kcal": 12345678'), []);
});

test('ningún fixture ni test trae ids o enlaces de hevy', () => {
  const scanned = files(SRC);
  assert.ok(scanned.some((file) => file.endsWith('.json')), 'sin goldens que revisar');
  const found = scanned.flatMap((file) => leaks(readFileSync(file, 'utf8')).map((what) => `${relative(SRC, file)}: ${what}`));
  assert.deepEqual(found, [], 'usa syntheticHistory, nunca un historial real');
});

test('el generador solo emite ids sintéticos', () => {
  [1, 7, 42, 2026].forEach((seed) => {
    const history = syntheticHistory({ seed, start: '2026-09-07', weeks: 12 });
    assert.deepEqual(leaks(JSON.stringify(history)), [], `semilla ${seed}`);
    const ids = [...history.templates.map((t) => t.id), ...history.repRanges.map((r) => r.templateId), ...history.workouts.flatMap((w) => [w.id, ...w.exercises.map((e) => e.templateId)])];
    assert.ok(
      ids.every((id) => id.startsWith(SYNTHETIC_PREFIX)),
      `semilla ${seed}: id sin prefijo sintético`,
    );
  });
});
