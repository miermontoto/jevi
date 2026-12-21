// el sw generado responde 200.html a toda navegación salvo las de SW_NETWORK_ONLY (vite.config.ts): el /authorize de
// oauth-as, que el daemon abre en el navegador al vincular un runner, tiene que llegar al servidor, o quien ya usa la
// pwa en ese navegador ve el 404 de la spa en vez del consent
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const CONFIG = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
const LIST_RE = /const SW_NETWORK_ONLY = \[([^\]]*)\];/;
const PASSED_RE = /\bnetworkOnly: SW_NETWORK_ONLY\b/;
const ITEM_RE = /'([^']+)'/g;
const SERVER_NAVIGATIONS = ['/oauth/authorize', '/api/auth/oidc/login', '/api/hevy/oauth/start'];

test('las navegaciones que responde el servidor no reciben el 200.html del sw', () => {
  assert.match(CONFIG, PASSED_RE);
  const prefixes = [...(LIST_RE.exec(CONFIG)?.[1] ?? '').matchAll(ITEM_RE)].map((m) => m[1] ?? '');
  assert.deepEqual(
    SERVER_NAVIGATIONS.filter((path) => !prefixes.some((prefix) => path.startsWith(prefix))),
    [],
  );
});
