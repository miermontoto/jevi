// el rum de openobserve nombra cada clic con el texto de lo pulsado y lo liga al titular; defaultPrivacyLevel
// 'mask-user-input' solo tapa los campos de formulario. con la raíz del documento en data-o2-privacy="mask"
// (PRIVACY_ATTR_NAME de @openobserve/browser-rum-core) todo clic lleva un marcador: ni una comida ni un peso llegan
// a openobserve, donde ninguna purga los alcanza
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const ROOT_RE = /<html\b[^>]*>/;
const MASK_RE = /\sdata-o2-privacy="mask"[\s>]/;

test('la raíz del documento enmascara toda la app para el rum', () => {
  const root = readFileSync(new URL('./app.html', import.meta.url), 'utf8').match(ROOT_RE)?.[0] ?? '';
  assert.match(root, MASK_RE);
});
