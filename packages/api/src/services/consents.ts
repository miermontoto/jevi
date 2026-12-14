// retirar un consentimiento. el de datos de salud deja sin base legal todo lo derivado de hevy y todo lo registrado
// de comida y peso (rgpd art. 9): en la misma transacción se cierra, se purga la conexión con sus filas y lo
// registrado, y se apunta la purga (solo recuentos); una sync en vuelo ya no escribe (el enlace no existe). el de ia
// purga lo que los agentes dejaron (estimaciones, alimentos vistos, respuestas). los dos cancelan los runs vivos del
// titular, y con ellos sus tokens per-run
import { AI_PROCESSING_CONSENT, HEALTH_DATA_CONSENT, type ConsentKind } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { purgeAiData } from '../queries/agent.js';
import { recordAudit } from '../queries/audit.js';
import { withdrawConsent } from '../queries/consents.js';
import { purgeHealthData } from '../queries/health.js';
import { getHevyConnection, purgeHevyData } from '../queries/hevy.js';
import { cancelAgentRuns } from './agent/revoke.js';

/** cierra el consentimiento vigente de `kind`; false si no había ninguno */
export function withdrawUserConsent(userId: number, kind: ConsentKind): boolean {
  const health = kind === HEALTH_DATA_CONSENT;
  const ai = kind === AI_PROCESSING_CONSENT;
  const connected = health && getHevyConnection(userId) !== null;
  const withdrawn = getDb().transaction(() => {
    const closed = withdrawConsent(userId, kind) > 0;
    // hevy primero: sus pesos cuentan como suyos y la purga de salud borra el resto
    if (health) recordAudit(userId, 'health.purge', { hevy: purgeHevyData(userId), ...purgeHealthData(userId) });
    if (ai) recordAudit(userId, 'ai.purge', purgeAiData(userId));
    return closed;
  });
  if (connected) recordAudit(userId, 'hevy.disconnect');
  if (health || ai) cancelAgentRuns(userId);
  return withdrawn;
}
