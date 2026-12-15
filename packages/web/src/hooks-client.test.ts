// el texto de cookies de la política de privacidad (legal_privacy_cookies_p1) vale solo con el rum apagado:
// hooks.client.ts arranca la telemetría del navegador con storage none, y el sdk ni se importa
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const HOOKS = readFileSync(new URL('./hooks.client.ts', import.meta.url), 'utf8');
const INIT_NONE_RE = /\binitBrowserTelemetry\(\{[^}]*\bstorage: BROWSER_STORAGE\.none\b[^}]*\}\);/;

test('el rum del navegador arranca apagado', () => {
  assert.match(HOOKS, INIT_NONE_RE);
});
