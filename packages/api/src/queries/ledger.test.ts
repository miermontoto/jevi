// retención del ledger de borrados: la poda se lleva lo que pasó de 3 años y deja lo demás; 3 años cubren de sobra
// los backups que el replay puede tener que corregir
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { closeDb } from '../db/connection.js';
import { hasLedgerEntry, insertLedgerEntry, pruneDeletionLedger, type LedgerEntry } from './ledger.js';
import { BACKUP, DELETION_LEDGER_RETENTION_MS, DELETION_SUBJECT_USER_PREFIX } from '../constants.js';

const dir = mkdtempSync(join(tmpdir(), 'jevi-ledger-'));
process.env.DATABASE_PATH = join(dir, 'jevi.db');

after(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const DAY_MS = 24 * 60 * 60_000;
const THREE_YEARS_DAYS = 3 * 365;

test('la poda del ledger borra lo de hace más de 3 años y nada más', () => {
  const now = Date.now();
  const entry = (user: number, ago: number): LedgerEntry => ({ subject: `${DELETION_SUBJECT_USER_PREFIX}${user}`, scope: 'account', at: new Date(now - ago) });
  const old = entry(1, DELETION_LEDGER_RETENTION_MS + DAY_MS);
  const kept = entry(2, DELETION_LEDGER_RETENTION_MS - DAY_MS);
  const recent = entry(3, DAY_MS);
  [old, kept, recent].forEach(insertLedgerEntry);

  assert.equal(pruneDeletionLedger(new Date(now - DELETION_LEDGER_RETENTION_MS)), 1);
  assert.deepEqual([old, kept, recent].map(hasLedgerEntry), [false, true, true]);
  assert.ok(DELETION_LEDGER_RETENTION_MS >= THREE_YEARS_DAYS * DAY_MS, 'al menos 3 años');
  assert.ok(DELETION_LEDGER_RETENTION_MS > BACKUP.maxAgeMs, 'el replay de cualquier backup encuentra sus apuntes');
});
