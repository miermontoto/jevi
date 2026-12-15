// re-aplicar el ledger de borrados tras restaurar un backup: cada borrado de las otras bases que esta no tiene se repite
// en orden, con su instante y por el mismo camino que el de verdad (borrar la cuenta, retirar un consentimiento,
// desconectar hevy, purge-hevy --all), así que su apunte queda idéntico y repetir el replay no hace nada. uno de un
// titular que aquí no existe solo se apunta. uno que esta ya tiene fue anterior a la copia: repetirlo borraría lo que el
// titular registró después de él. al final, los ids de titular de las otras bases quedan reservados y el barrido de
// fotos borra los blobs que ya no cita nadie
import { AI_PROCESSING_CONSENT, HEALTH_DATA_CONSENT, type DeletionScope } from '@jevi/contracts';
import { purgeAllHevyData } from '../queries/hevy.js';
import { hasLedgerEntry, insertLedgerEntry, reserveUserIds, type LedgerFile } from '../queries/ledger.js';
import { getUser } from '../queries/users.js';
import { deleteAccount } from './account.js';
import { mealPhotos } from './agent/photos.js';
import { withdrawUserConsent } from './consents.js';
import { disconnectHevy } from './hevy/connect.js';
import { DELETION_SUBJECT_ALL, DELETION_SUBJECT_USER_PREFIX } from '../constants.js';

const NO_USERS = 0;
const REPLAY: Readonly<Record<DeletionScope, (userId: number, at: Date) => unknown>> = {
  account: deleteAccount,
  hevy: disconnectHevy,
  health: (userId, at) => withdrawUserConsent(userId, HEALTH_DATA_CONSENT, at),
  ai: (userId, at) => withdrawUserConsent(userId, AI_PROCESSING_CONSENT, at),
};

export interface ReplayResult {
  applied: number;
  known: number;
}

/** re-aplica sobre esta base los borrados de `sources` que no tiene */
export async function replayLedger(sources: readonly LedgerFile[]): Promise<ReplayResult> {
  const entries = sources.flatMap((source) => source.entries).sort((a, b) => a.at.getTime() - b.at.getTime());
  let applied = 0;
  for (const entry of entries) {
    if (hasLedgerEntry(entry)) continue;
    const userId = entry.subject.startsWith(DELETION_SUBJECT_USER_PREFIX) ? Number(entry.subject.slice(DELETION_SUBJECT_USER_PREFIX.length)) : null;
    if (entry.subject === DELETION_SUBJECT_ALL) purgeAllHevyData(entry.at);
    else if (userId !== null && getUser(userId)) await REPLAY[entry.scope](userId, entry.at);
    // el camino de verdad ya lo apuntó (con los del mismo instante, que el bucle ya no repite); sin titular, aquí
    insertLedgerEntry(entry);
    applied += 1;
  }
  reserveUserIds(Math.max(NO_USERS, ...sources.map((source) => source.lastUserId)));
  await mealPhotos().sweep(Date.now());
  return { applied, known: entries.length - applied };
}
