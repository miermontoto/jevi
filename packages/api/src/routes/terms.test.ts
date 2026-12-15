// los términos (j7a): se aceptan con el sha256 del documento servido y la casilla de la edad; hasta entonces (y otra vez
// si cambia la versión) no se escribe nada ni se lee nada de salud, salvo aceptarlos y lo que saca de la cuenta; la
// sesión de solo lectura del escaparate no los acepta
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';
import {
  ACCOUNT_ERRORS,
  AI_PROCESSING_CONSENT,
  CONSENT_ERROR,
  CONSENT_KINDS,
  CONSENT_VERSIONS,
  HEALTH_DATA_CONSENT,
  TERMS_CONSENT,
  type AgentStatusResponse,
  type ConsentKind,
  type ConsentTextResponse,
  type HevyStatusResponse,
  type MeResponse,
} from '@jevi/contracts';
import app from '../app.js';
import { closeDb, getDb } from '../db/connection.js';
import { authSession } from '../db/schema.js';
import { CONSENT_TEXT_KEYS } from '../messages.js';
import { grantConsent, hasActiveConsent } from '../queries/consents.js';
import { consentRequest, testUser } from '../testing/hevy-env.js';
import { SESSION_COOKIE } from '../constants.js';

const dir = mkdtempSync(join(tmpdir(), 'jevi-terms-'));
process.env.DATABASE_PATH = join(dir, 'jevi.db');
after(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const TERMS_PAGE = new URL('../../../web/src/routes/(doc)/terms/+page.svelte', import.meta.url);
const AGE_STATEMENT_KEY = 'terms_age_statement';
const DAY = '2026-12-14';
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const get = (token: string, path: string) => app.request(path, { headers: cookie(token) });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });
const statusOf = async (token: string) => ((await (await get(token, '/api/me')).json()) as MeResponse).termsStatus;
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

test('el documento que se acepta es el que enseña /terms, entero, con la declaración de la edad', () => {
  const page = readFileSync(TERMS_PAGE, 'utf8');
  const shown = CONSENT_TEXT_KEYS.terms.filter((key) => key !== AGE_STATEMENT_KEY);
  assert.ok(shown.length > 1);
  assert.deepEqual(shown.filter((key) => !page.includes(`m.${key}`)), [], 'cada clave servida sale en la página');
  assert.equal(CONSENT_TEXT_KEYS.terms.at(-1), AGE_STATEMENT_KEY);
});

test('sin los términos no se escribe ni se lee salud; aceptarlos pide la edad y el sha256 servido', async () => {
  const { token } = testUser('terms-new', { terms: false });
  assert.equal(await statusOf(token), 'new');
  const blocked = await send(token, 'PUT', `/api/weights/${DAY}`, { kg: 80 });
  assert.deepEqual([blocked.status, await errorOf(blocked)], [403, ACCOUNT_ERRORS.terms]);
  const read = await get(token, '/api/weights');
  assert.deepEqual([read.status, await errorOf(read)], [403, ACCOUNT_ERRORS.terms], 'tampoco se lee salud');
  const early = await send(token, 'POST', '/api/consents', consentRequest('ai_processing'));
  assert.deepEqual([early.status, await errorOf(early)], [403, ACCOUNT_ERRORS.terms], 'ni se concede ia antes');

  // lo que no espera a los términos: el idioma de la pantalla que los pide y lo que saca de la cuenta
  assert.equal((await send(token, 'PATCH', '/api/me', { locale: 'es' })).status, 200);
  assert.equal((await send(token, 'POST', '/api/account/delete', { phrase: 'no' })).status, 400, 'pasa el gate y pide la frase');

  const served = (await (await get(token, '/api/consents/text?kind=terms&locale=es')).json()) as ConsentTextResponse;
  assert.equal(served.paragraphs.length, CONSENT_TEXT_KEYS.terms.length);
  assert.equal(served.paragraphs.at(-1), 'Tengo 16 años o más.');
  const withoutAge = { ...consentRequest(TERMS_CONSENT, 'es'), ageConfirmed: undefined };
  assert.equal((await send(token, 'POST', '/api/consents', withoutAge)).status, 400, 'sin la casilla de la edad');
  const stale = await send(token, 'POST', '/api/consents', { ...consentRequest(TERMS_CONSENT, 'es'), textSha256: 'b'.repeat(64) });
  assert.deepEqual([stale.status, await errorOf(stale)], [409, ACCOUNT_ERRORS.consentTextChanged]);
  assert.equal(await statusOf(token), 'new');

  assert.equal((await send(token, 'POST', '/api/consents', consentRequest(TERMS_CONSENT, 'es'))).status, 204);
  assert.equal(await statusOf(token), 'accepted');
  assert.equal((await send(token, 'PUT', `/api/weights/${DAY}`, { kg: 80 })).status, 204);
  assert.equal((await get(token, '/api/weights')).status, 200);
  assert.equal((await send(token, 'POST', '/api/consents', consentRequest('ai_processing'))).status, 204);
});

test('una versión nueva de los términos los pide otra vez; el escaparate de solo lectura lee sin ellos', async () => {
  const { userId, token } = testUser('terms-changed', { terms: false });
  grantConsent(userId, { kind: TERMS_CONSENT, version: `${CONSENT_VERSIONS.terms}-old`, textSha256: 'a'.repeat(64) });
  assert.equal(await statusOf(token), 'changed');
  assert.equal((await send(token, 'PUT', `/api/weights/${DAY}`, { kg: 80 })).status, 403);
  assert.equal((await send(token, 'POST', '/api/consents', consentRequest(TERMS_CONSENT))).status, 204);
  assert.equal(await statusOf(token), 'accepted');

  const showcase = testUser('terms-showcase', { terms: false });
  getDb().update(authSession).set({ readonly: true }).where(eq(authSession.token, showcase.token)).run();
  assert.equal((await get(showcase.token, '/api/weights')).status, 200);
  const write = await send(showcase.token, 'PUT', `/api/weights/${DAY}`, { kg: 80 });
  assert.equal(write.status, 403, 'pero sigue sin escribir');
});

// cada clase con su versión: subir una pide solo esa (los términos en la pantalla que los pide, salud y ia en sus
// tarjetas, que leen healthConsent y aiConsent)
test('subir la versión de los términos no toca salud ni ia, y subir la de salud no toca los términos ni ia', async () => {
  const versions = CONSENT_VERSIONS as Record<ConsentKind, string>;
  const saved = { ...versions };
  const { userId, token } = testUser('terms-versions');
  grantConsent(userId, { kind: AI_PROCESSING_CONSENT, version: versions.ai_processing, textSha256: 'b'.repeat(64) });
  const valid = () => CONSENT_KINDS.filter((kind) => hasActiveConsent(userId, kind));
  const cards = async () => [
    ((await (await get(token, '/api/hevy')).json()) as HevyStatusResponse).healthConsent,
    ((await (await get(token, '/api/agent')).json()) as AgentStatusResponse).aiConsent,
  ];
  try {
    versions.terms = `${saved.terms}-next`;
    assert.equal(await statusOf(token), 'changed');
    assert.deepEqual(valid(), [HEALTH_DATA_CONSENT, AI_PROCESSING_CONSENT]);
    assert.deepEqual(await cards(), [true, true]);
    assert.equal((await send(token, 'PUT', `/api/weights/${DAY}`, { kg: 80 })).status, 403);
    assert.equal((await send(token, 'POST', '/api/consents', { ...consentRequest(TERMS_CONSENT), version: saved.terms })).status, 400, 'la versión de antes ya no');
    assert.equal((await send(token, 'POST', '/api/consents', consentRequest(TERMS_CONSENT))).status, 204);
    assert.equal(await statusOf(token), 'accepted');

    versions.health_data = `${saved.health_data}-next`;
    assert.deepEqual(valid(), [TERMS_CONSENT, AI_PROCESSING_CONSENT]);
    assert.equal(await statusOf(token), 'accepted');
    assert.deepEqual(await cards(), [false, true]);
    const read = await get(token, '/api/weights');
    assert.deepEqual([read.status, await errorOf(read)], [403, CONSENT_ERROR]);
  } finally {
    Object.assign(versions, saved);
  }
});
