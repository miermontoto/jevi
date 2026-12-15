// la pantalla de los términos enseña lo que se acepta: el documento que sirve la api (su sha256 es el que se guarda),
// nunca el del bundle, que una pwa vieja puede tener desfasado; la casilla de la edad es su última línea
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const GATE = readFileSync(new URL('./lib/components/TermsGate.svelte', import.meta.url), 'utf8');
const BUNDLED_TERMS_RE = /m\.(terms_age_statement|legal_terms_(?!link\b|title\b)\w+)\(/;

test('la pantalla de los términos enseña el documento servido y su declaración de la edad', () => {
  assert.match(GATE, /\{#each served\.paragraphs\.slice\(0, -1\) as /);
  assert.match(GATE, /<input type="checkbox"[^>]*\/> \{served\.paragraphs\.at\(-1\)\}/);
  assert.doesNotMatch(GATE, BUNDLED_TERMS_RE, 'ningún texto del documento sale del bundle');
});
