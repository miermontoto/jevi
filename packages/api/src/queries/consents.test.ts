// ledger de consentimientos: una versión nueva cierra la vigente, la retirada la cierra y cada titular ve lo suyo
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { closeDb } from '../db/connection.js';
import { createUser } from './users.js';
import { grantConsent, listConsents, withdrawConsent } from './consents.js';

const dir = mkdtempSync(join(tmpdir(), 'jevi-consents-'));
process.env.DATABASE_PATH = join(dir, 'jevi.db');

after(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const SHA = 'a'.repeat(64);
const active = (userId: number) => listConsents(userId).filter((c) => c.withdrawnAt === null);

test('conceder, re-conceder otra versión y retirar', () => {
  const { id } = createUser({ sub: 'consents-sub', email: null, name: null });
  grantConsent(id, { kind: 'terms', version: 'draft-1', textSha256: SHA });
  grantConsent(id, { kind: 'health_data', version: 'draft-1', textSha256: SHA });
  grantConsent(id, { kind: 'terms', version: 'draft-2', textSha256: SHA });

  assert.equal(listConsents(id).length, 3);
  assert.deepEqual(active(id).map((c) => `${c.kind}@${c.version}`).sort(), ['health_data@draft-1', 'terms@draft-2']);

  assert.equal(withdrawConsent(id, 'health_data'), 1);
  assert.equal(withdrawConsent(id, 'health_data'), 0);
  assert.deepEqual(active(id).map((c) => c.kind), ['terms']);
});

test('el ledger de un titular no ve el de otro', () => {
  const { id } = createUser({ sub: 'other-consents-sub', email: null, name: null });
  assert.deepEqual(listConsents(id), []);
  assert.equal(withdrawConsent(id, 'terms'), 0);
});
