// el titular por su sub de mier id: el primer login lo crea y los siguientes refrescan su correo y su nombre
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { closeDb } from '../db/connection.js';
import { findOrCreateUserByOidc } from './auth.js';

const dir = mkdtempSync(join(tmpdir(), 'jevi-auth-'));
process.env.DATABASE_PATH = join(dir, 'jevi.db');

after(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

test('un login con el mismo sub es el mismo titular, con el correo y el nombre que trae', () => {
  const first = findOrCreateUserByOidc({ sub: 'auth-sub', email: 'old@example.com', name: 'Old' });
  const again = findOrCreateUserByOidc({ sub: 'auth-sub', email: 'new@example.com', name: null });
  assert.equal(again.id, first.id);
  assert.deepEqual([again.email, again.name], ['new@example.com', null]);
  assert.equal(findOrCreateUserByOidc({ sub: 'auth-sub', email: 'new@example.com', name: null }).id, first.id);
});
