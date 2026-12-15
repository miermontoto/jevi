// backup diario cifrado: un tick por hora (también al arrancar) que primero poda y después solo copia si el último
// backup del directorio tiene más de un día. sin BACKUP_AGE_RECIPIENT no copia; la config se lee en cada tick, así que
// un destinatario mal puesto sale como error del job y no tumba el arranque
import { readdir } from 'node:fs/promises';
import { createLogger, every, type JobContext } from '@platform/observability';
import { config } from '../config.js';
import { createBackup, msSinceLastBackup, pruneBackups } from '../services/backup.js';
import { BACKUP } from '../constants.js';

const log = createLogger('backup');

/** un tick: la poda primero y aparte (ni un tick sin copia, ni una copia fallida, ni la falta de destinatario la
 *  saltan); después la copia, si toca */
export async function backupTick(job: JobContext, now: number): Promise<void> {
  try {
    job.span.setAttribute('backup.pruned', await pruneBackups(config.backupDir, now));
  } catch (err) {
    log.error('poda de backups fallida:', (err as Error).message);
  }
  const backup = config.backup;
  job.span.setAttribute('backup.enabled', backup !== null);
  if (!backup || msSinceLastBackup(await readdir(backup.dir), now) < BACKUP.intervalMs) return;
  job.span.setAttribute('backup.file', await createBackup(backup, job, new Date(now)));
}

export const startBackupJob = (): (() => void) => every('backup', BACKUP.checkMs, (job) => backupTick(job, Date.now()), { runAtStart: true });
