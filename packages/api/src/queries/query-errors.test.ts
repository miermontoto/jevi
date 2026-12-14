// tripwire: drizzle sobre better-sqlite3 (síncrono) lanza el SqliteError del driver, que nombra restricciones y
// columnas pero nunca valores. sus drivers async ya envuelven en DrizzleQueryError con los valores ligados en el
// mensaje («params: …»); si un bump lo extiende al síncrono, el log, el span y la respuesta del onError de core-api
// llevarían datos de salud. este test falla entonces: toca redactar antes de subir drizzle
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { after, test } from 'node:test';
import { closeDb } from '../db/connection.js';
import { upsertManualWeight } from './weights.js';

const dir = mkdtempSync(join(tmpdir(), 'jevi-query-errors-'));
process.env.DATABASE_PATH = join(dir, 'jevi.db');

after(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

// un usuario que no existe: la fk falla con el peso entre los valores ligados
const MISSING_USER = 999_999;
const KG = 83.71;

test('a failing health insert throws without its bound values', () => {
  assert.throws(
    () => upsertManualWeight(MISSING_USER, '2026-12-14', KG, null),
    (err: unknown) => {
      assert.ok(!inspect(err, { depth: Infinity }).includes(String(KG)), 'drizzle now carries bound values in its errors: redact them before this bump');
      return true;
    },
  );
});
