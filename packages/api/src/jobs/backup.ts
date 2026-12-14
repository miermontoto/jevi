// backup diario cifrado: un tick por hora (también al arrancar) que solo copia si el último backup del directorio
// tiene más de un día. sin BACKUP_AGE_RECIPIENT el tick no hace nada; la config se lee en cada tick, así que un
// destinatario mal puesto sale como error del job y no tumba el arranque
import { readdir } from 'node:fs/promises';
import { every } from '@platform/observability';
import { config } from '../config.js';
import { createBackup, msSinceLastBackup } from '../services/backup.js';
import { BACKUP } from '../constants.js';

export function startBackupJob(): () => void {
  return every(
    'backup',
    BACKUP.checkMs,
    async (job) => {
      const backup = config.backup;
      job.span.setAttribute('backup.enabled', backup !== null);
      if (!backup || msSinceLastBackup(await readdir(backup.dir), Date.now()) < BACKUP.intervalMs) return;
      job.span.setAttribute('backup.file', await createBackup(backup, job));
    },
    { runAtStart: true },
  );
}
