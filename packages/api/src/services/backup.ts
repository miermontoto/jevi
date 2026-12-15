// backups de la base: copia en línea de sqlite (segura con wal y escrituras en marcha) a un temporal del contenedor,
// cifrada con age a la clave pública de BACKUP_AGE_RECIPIENT y escrita de forma atómica en BACKUP_DIR (montado del
// host). el claro nunca sale del contenedor y se borra siempre; descifrar solo es posible con la identidad de juan
import { Encrypter } from 'age-encryption';
import { chown, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JobContext } from '@platform/observability';
import { getSqlite } from '../db/connection.js';
import type { BackupConfig } from '../config.js';
import { BACKUP, BACKUP_FILE_RE } from '../constants.js';

const STAMP_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;
const TMP_PREFIX = '.tmp-';
const DAY_MS = 24 * 60 * 60_000;
const ISO_WEEK_DAYS = 7;
const MISSING_DIR = 'ENOENT';

/** el sello utc de un nombre de backup: 2026-12-14T03:15:00Z → 20261214T031500Z */
export const backupStamp = (at: Date): string => at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

const stampTime = (stamp: string): number => {
  const [, y, mo, d, h, mi, s] = STAMP_RE.exec(stamp) ?? [];
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
};

// semana iso (utc) como clave: su lunes en días desde epoch (getUTCDay cuenta desde el domingo)
const isoWeek = (time: number): number => Math.floor(time / DAY_MS) - ((new Date(time).getUTCDay() + ISO_WEEK_DAYS - 1) % ISO_WEEK_DAYS);

/** los backups (por nombre) que sobran a `now`: los de maxAgeMs - checkMs o más (el siguiente tick llegaría tarde), y
 * los que quedan fuera de los keepDaily más recientes sin ser el último de una de las keepWeekly semanas iso más
 * recientes. un nombre que no es de backup nunca se toca */
export function backupsToPrune(names: readonly string[], now: number): string[] {
  const dated = names
    .flatMap((name) => {
      const stamp = BACKUP_FILE_RE.exec(name)?.[1];
      return stamp ? [{ name, time: stampTime(stamp) }] : [];
    })
    .sort((a, b) => b.time - a.time);
  const newestPerWeek = new Map<number, string>();
  dated.forEach(({ name, time }) => {
    const week = isoWeek(time);
    if (!newestPerWeek.has(week)) newestPerWeek.set(week, name);
  });
  const keep = new Set([...dated.slice(0, BACKUP.keepDaily).map((b) => b.name), ...[...newestPerWeek.values()].slice(0, BACKUP.keepWeekly)]);
  return dated.filter((b) => !keep.has(b.name) || now - b.time >= BACKUP.maxAgeMs - BACKUP.checkMs).map((b) => b.name);
}

/** milisegundos desde el backup más reciente de `names`; Infinity si no hay ninguno */
export function msSinceLastBackup(names: readonly string[], now: number): number {
  const times = names.flatMap((name) => {
    const stamp = BACKUP_FILE_RE.exec(name)?.[1];
    return stamp ? [stampTime(stamp)] : [];
  });
  return times.length ? now - Math.max(...times) : Infinity;
}

/** borra de `dir` los backups que sobran a `now`; sin el directorio (sin backups configurados), nada. devuelve cuántos */
export async function pruneBackups(dir: string, now: number): Promise<number> {
  const names = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === MISSING_DIR) return [];
    throw err;
  });
  const pruned = backupsToPrune(names, now);
  await Promise.all(pruned.map((file) => unlink(join(dir, file))));
  return pruned.length;
}

/** copia, cifra y escribe un backup nuevo en `dir` (la poda va aparte, en cada tick); devuelve el nombre escrito */
export async function createBackup({ dir, recipient }: BackupConfig, job: JobContext, now = new Date()): Promise<string> {
  const name = `jevi-${backupStamp(now)}.db.age`;
  const plain = join(tmpdir(), `${TMP_PREFIX}${name.replace(/\.age$/, '')}`);
  const partial = join(dir, `${TMP_PREFIX}${name}`);
  try {
    await getSqlite().backup(plain);
    const encrypter = new Encrypter();
    encrypter.addRecipient(recipient);
    const sealed = await encrypter.encrypt(await readFile(plain));
    // el contenedor corre como root: el fichero pasa al dueño del directorio del host, que es quien lo lee
    const { uid, gid } = await stat(dir);
    await writeFile(partial, sealed, { mode: BACKUP.fileMode });
    await chown(partial, uid, gid);
    await rename(partial, join(dir, name));
    job.span.setAttribute('backup.bytes', sealed.length);
  } finally {
    await Promise.all([plain, partial].map((file) => unlink(file).catch(() => undefined)));
  }
  return name;
}
