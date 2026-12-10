// semana iso en la zona del titular: el lunes de madrid a las 00:30 aún es domingo en utc
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isoWeekStart } from './index.js';

test('isoWeekStart devuelve el lunes local de la semana iso', () => {
  const mondayMadrid = Date.parse('2026-12-13T23:30:00Z');
  assert.equal(isoWeekStart(mondayMadrid, 'Europe/Madrid'), '2026-12-14');
  assert.equal(isoWeekStart(mondayMadrid, 'UTC'), '2026-12-07');
  assert.equal(isoWeekStart(Date.parse('2026-12-20T12:00:00Z'), 'UTC'), '2026-12-14');
  assert.equal(isoWeekStart(Date.parse('2027-01-01T12:00:00Z'), 'UTC'), '2026-12-28');
});
