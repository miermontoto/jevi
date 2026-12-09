// trinquete de pureza: el motor no hace io ni lee reloj o azar, así cada métrica es reproducible desde sus entradas
// (golden tests sobre historial sintético). los tests sí pueden: se excluyen.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const SRC = dirname(fileURLToPath(import.meta.url));
const IMPURE = [
  { re: /from\s+['"](?:node:)?(?:fs|net|http|https|child_process|worker_threads|os|crypto)['"]/, what: 'io de node' },
  { re: /from\s+['"]@platform\//, what: 'paquetes de plataforma (io)' },
  { re: /\bDate\.now\(|\bnew Date\(\s*\)/, what: 'reloj' },
  { re: /\bMath\.random\(/, what: 'azar' },
  { re: /\bprocess\.|\bfetch\(/, what: 'entorno o red' },
] as const;

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? sources(join(dir, d.name)) : d.name.endsWith('.ts') && !d.name.endsWith('.test.ts') ? [join(dir, d.name)] : [],
  );

test('el código del motor es puro', () => {
  const files = sources(SRC);
  assert.ok(files.length > 0, 'sin fuentes que revisar');
  const impure = files.flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    return IMPURE.filter(({ re }) => re.test(text)).map(({ what }) => `${relative(SRC, file)}: ${what}`);
  });
  assert.deepEqual(impure, [], 'el motor recibe lo impuro (fechas, semillas, datos) por parámetro');
});
