// backups: la poda guarda los diarios y uno por semana, el cifrado solo abre con la identidad y el claro no se queda
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Decrypter, generateIdentity, identityToRecipient } from 'age-encryption';
import type { JobContext } from '@platform/observability';
import { closeDb } from '../db/connection.js';
import { createUser } from '../queries/users.js';
import { config } from '../config.js';
import { backupStamp, backupsToPrune, createBackup, msSinceLastBackup } from './backup.js';
import { backupTick } from '../jobs/backup.js';
import { BACKUP, BACKUP_FILE_RE } from '../constants.js';

const dir = mkdtempSync(join(tmpdir(), 'jevi-backup-'));
process.env.DATABASE_PATH = join(dir, 'jevi.db');
const out = join(dir, 'backups');

after(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const DAY_MS = 24 * 60 * 60_000;
const SQLITE_HEADER = 'SQLite format 3\0';
const FILE_MODE_MASK = 0o777;
const job = { span: { setAttribute: () => undefined } } as unknown as JobContext;
const nameAt = (time: number) => `jevi-${backupStamp(new Date(time))}.db.age`;
// 70 días seguidos a las 03:00 utc, del más nuevo al más viejo
const NEWEST = Date.UTC(2026, 11, 14, 3);
const daily = Array.from({ length: 70 }, (_, i) => nameAt(NEWEST - i * DAY_MS));

test('el sello del nombre es utc compacto y casa con el patrón', () => {
  assert.equal(backupStamp(new Date(Date.UTC(2026, 11, 14, 3, 15, 0))), '20261214T031500Z');
  assert.match(nameAt(NEWEST), BACKUP_FILE_RE);
});

test('la poda guarda los keepDaily más nuevos y el último de cada una de las keepWeekly semanas', () => {
  const pruned = new Set(backupsToPrune([...daily, 'notas.txt', `.tmp-${daily[0]}`], NEWEST));
  const kept = daily.filter((name) => !pruned.has(name));
  assert.deepEqual(daily.slice(0, BACKUP.keepDaily).filter((name) => pruned.has(name)), [], 'ningún diario reciente se poda');
  assert.ok(!pruned.has('notas.txt') && !pruned.has(`.tmp-${daily[0]}`), 'lo que no es un backup no se toca');
  // lunes iso de cada copia guardada: como mucho keepWeekly semanas, y las fuera de los diarios son una por semana
  const monday = (name: string) => {
    const time = Date.parse(name.replace(/^jevi-(\d{4})(\d{2})(\d{2})T.*$/, '$1-$2-$3'));
    return time - ((new Date(time).getUTCDay() + 6) % 7) * DAY_MS;
  };
  const weeks = new Set(kept.map(monday));
  assert.ok(weeks.size <= BACKUP.keepWeekly + 1, `semanas guardadas: ${weeks.size}`);
  const weekly = kept.slice(BACKUP.keepDaily);
  assert.equal(new Set(weekly.map(monday)).size, weekly.length, 'fuera de los diarios, una copia por semana');
  assert.ok(pruned.has(daily.at(-1)!), 'la más vieja se poda');
});

// un año de ticks por hora con copias cada 25 h (el día y la hora de retraso del tick) y 40 días de copias fallidas en
// medio (lo guardado envejece sin copias nuevas que lo desplacen), y tras un mes sin copias: lo guardado nunca llega a
// los 28 días que promete la política
const POLICY_MAX_DAYS = 28;
const HOUR_MS = 60 * 60_000;
const LATE_BACKUP_MS = 25 * HOUR_MS;
const OUTAGE = { from: NEWEST + 100 * DAY_MS, to: NEWEST + 140 * DAY_MS };
test(`ningún backup guardado llega a los ${POLICY_MAX_DAYS} días, ni con ticks tardíos ni tras semanas sin copias`, () => {
  assert.ok(BACKUP.maxAgeMs <= POLICY_MAX_DAYS * DAY_MS && BACKUP.checkMs === HOUR_MS);
  let kept: string[] = [];
  let last = -Infinity;
  for (let now = NEWEST; now < NEWEST + 365 * DAY_MS; now += HOUR_MS) {
    const oldest = Math.min(...kept.map((name) => Date.parse(name.replace(/^jevi-(\d{4})(\d{2})(\d{2})T(\d{2}).*$/, '$1-$2-$3T$4:00:00Z'))));
    assert.ok(!kept.length || now - oldest < POLICY_MAX_DAYS * DAY_MS, `${(now - oldest) / DAY_MS} días`);
    const pruned = new Set(backupsToPrune(kept, now));
    kept = kept.filter((name) => !pruned.has(name));
    const failing = now >= OUTAGE.from && now < OUTAGE.to;
    if (!failing && now - last >= LATE_BACKUP_MS) [kept, last] = [[...kept, nameAt(now)], now];
  }
  const afterGap = NEWEST + 400 * DAY_MS;
  assert.deepEqual(backupsToPrune([...kept, nameAt(afterGap)], afterGap).sort(), [...kept].sort(), 'tras el hueco solo queda la copia nueva');
});

test('msSinceLastBackup mira el sello más reciente; sin backups, Infinity', () => {
  assert.equal(msSinceLastBackup([], NEWEST), Infinity);
  assert.equal(msSinceLastBackup(['otro.txt', ...daily.slice(3)], NEWEST), 3 * DAY_MS);
});

test('un backup se cifra para el destinatario, queda 0600 y sin claro', async () => {
  const identity = await generateIdentity();
  const recipient = await identityToRecipient(identity);
  createUser({ sub: 'backup-sub-marker', email: null, name: null });
  mkdirSync(out);

  const name = await createBackup({ dir: out, recipient }, job, new Date(NEWEST + DAY_MS));
  const files = readdirSync(out);
  assert.ok(files.includes(name));
  assert.ok(!files.some((f) => f.startsWith('.tmp-')), 'sin parciales');
  assert.ok(!readdirSync(tmpdir()).some((f) => f.startsWith(`.tmp-${name.replace(/\.age$/, '')}`)), 'el claro se borra');
  assert.equal(statSync(join(out, name)).mode & FILE_MODE_MASK, BACKUP.fileMode);

  const sealed = readFileSync(join(out, name));
  assert.ok(!sealed.includes('backup-sub-marker'), 'cifrado: el dato no aparece en claro');
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  const plain = Buffer.from(await decrypter.decrypt(sealed));
  assert.equal(plain.subarray(0, SQLITE_HEADER.length).toString('latin1'), SQLITE_HEADER);
  assert.ok(plain.includes('backup-sub-marker'), 'la copia lleva los datos');

  const other = new Decrypter();
  other.addIdentity(await generateIdentity());
  await assert.rejects(other.decrypt(sealed), 'otra identidad no abre el backup');
});

// la poda no depende de la copia: sin destinatario, sin copia que toque o con la copia fallando, el tick poda igual
test('cada tick poda primero: sin destinatario, sin copia que toque y con la copia fallando', async () => {
  const ticks = join(dir, 'ticks');
  mkdirSync(ticks);
  process.env.BACKUP_DIR = ticks;
  const stale = nameAt(NEWEST - BACKUP.maxAgeMs);
  const files = (...names: string[]) => {
    names.forEach((name) => writeFileSync(join(ticks, name), ''));
    return () => readdirSync(ticks).sort();
  };
  try {
    delete process.env.BACKUP_AGE_RECIPIENT;
    const recent = nameAt(NEWEST - 2 * DAY_MS);
    let left = files(stale, recent);
    await backupTick(job, NEWEST);
    assert.deepEqual(left(), [recent], 'sin destinatario');

    process.env.BACKUP_AGE_RECIPIENT = await identityToRecipient(await generateIdentity());
    const fresh = nameAt(NEWEST - DAY_MS / 2);
    left = files(stale, fresh);
    await backupTick(job, NEWEST);
    assert.deepEqual(left(), [recent, fresh].sort(), 'sin copia que toque');

    process.env.BACKUP_AGE_RECIPIENT = `age1${'q'.repeat(58)}`;
    left = files(stale);
    await assert.rejects(backupTick(job, NEWEST + DAY_MS), 'la copia falla');
    assert.deepEqual(left(), [recent, fresh].sort(), 'pero la poda ya se hizo');
  } finally {
    delete process.env.BACKUP_DIR;
    delete process.env.BACKUP_AGE_RECIPIENT;
  }
});

test('BACKUP_AGE_RECIPIENT: vacío apaga, una identidad pegada por error lanza sin repetir el valor', () => {
  delete process.env.BACKUP_AGE_RECIPIENT;
  assert.equal(config.backup, null);
  const secret = 'AGE-SECRET-KEY-1QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ';
  process.env.BACKUP_AGE_RECIPIENT = secret;
  assert.throws(() => config.backup, (err: Error) => !err.message.includes(secret));
  process.env.BACKUP_AGE_RECIPIENT = 'age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq';
  assert.deepEqual(config.backup, { dir: BACKUP.dirDefault, recipient: process.env.BACKUP_AGE_RECIPIENT });
  delete process.env.BACKUP_AGE_RECIPIENT;
});
