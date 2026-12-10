// retirar un consentimiento. el de datos de salud deja sin base legal todo lo derivado de hevy (rgpd art. 9): en la
// misma transacción se cierra y se purga la conexión con sus filas; una sync en vuelo ya no escribe (el enlace no
// existe)
import { HEALTH_DATA_CONSENT, type ConsentKind } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { recordAudit } from '../queries/audit.js';
import { withdrawConsent } from '../queries/consents.js';
import { getHevyConnection, purgeHevyData } from '../queries/hevy.js';

/** cierra el consentimiento vigente de `kind`; false si no había ninguno */
export function withdrawUserConsent(userId: number, kind: ConsentKind): boolean {
  const health = kind === HEALTH_DATA_CONSENT;
  const connected = health && getHevyConnection(userId) !== null;
  const withdrawn = getDb().transaction(() => {
    const closed = withdrawConsent(userId, kind) > 0;
    if (health) purgeHevyData(userId);
    return closed;
  });
  if (connected) recordAudit(userId, 'hevy.disconnect');
  return withdrawn;
}
