// sha-256 en ts puro contra el de node (bordes de bloque y unicode) y json canónico independiente del orden de claves
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { canonicalJson, sha256Hex } from './hash.js';
import { median, theilSen } from './stats.js';

const node = (text: string) => createHash('sha256').update(text).digest('hex');

test('sha256Hex coincide con node:crypto en los bordes de bloque y con unicode', () => {
  const lengths = [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 1_000];
  lengths.forEach((n) => assert.equal(sha256Hex('a'.repeat(n)), node('a'.repeat(n)), `longitud ${n}`));
  ['pechuga de pollo', 'Ñandú 🍌 crème brûlée', '{"k":1}'].forEach((text) => assert.equal(sha256Hex(text), node(text)));
});

test('canonicalJson ordena las claves a cualquier profundidad y respeta el orden de las listas', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [2, 1], c: null } }), canonicalJson({ a: { c: null, d: [2, 1] }, b: 1 }));
  assert.notEqual(canonicalJson({ a: [1, 2] }), canonicalJson({ a: [2, 1] }));
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
});

test('mediana y theil–sen: la pendiente no se mueve por un valor atípico', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
  const line = [0, 1, 2, 3, 4, 5, 6].map((x) => ({ x, y: 2 * x + 1 }));
  assert.equal(theilSen(line), 2);
  assert.equal(theilSen([...line.slice(0, 6), { x: 6, y: 100 }]), 2);
  assert.equal(theilSen([{ x: 1, y: 1 }, { x: 1, y: 5 }]), null, 'sin dos x distintas no hay pendiente');
});
