// retirar un consentimiento. el de datos de salud deja sin base legal todo lo derivado de hevy y todo lo registrado
// de comida y peso (rgpd art. 9): en la misma transacción se cierra, se purga la conexión con sus filas y lo
// registrado, y se apunta la purga (solo recuentos); una sync en vuelo ya no escribe (el enlace no existe). el de ia
// purga lo que los agentes dejaron (estimaciones con su foto, alimentos vistos, respuestas y los runs con su feed). los
// dos cancelan antes los runs vivos del titular, y con ellos sus tokens per-run (la purga borra sus filas), y después
// borran del almacén los blobs de sus fotos que ya no cita nadie (el resto del almacén es del barrido)
import { AI_PROCESSING_CONSENT, HEALTH_DATA_CONSENT, TERMS_CONSENT, type ConsentKind } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { purgeAiData } from '../queries/agent.js';
import { recordAudit } from '../queries/audit.js';
import { withdrawConsent } from '../queries/consents.js';
import { purgeHealthData } from '../queries/health.js';
import { getHevyConnection, purgeHevyData } from '../queries/hevy.js';
import { listMealPhotoShas } from '../queries/meal-photos.js';
import { mealPhotos } from './agent/photos.js';
import { cancelAgentRuns } from './agent/revoke.js';

/** cierra el consentimiento vigente de `kind`; false si no había ninguno. `at`: el instante de la retirada (el de su
 *  apunte en el ledger, que replay-ledger re-aplica tal cual) */
export async function withdrawUserConsent(userId: number, kind: ConsentKind, at = new Date()): Promise<boolean> {
  const health = kind === HEALTH_DATA_CONSENT;
  const ai = kind === AI_PROCESSING_CONSENT;
  const connected = health && getHevyConnection(userId) !== null;
  // los blobs de sus fotos, antes de que la purga borre las filas que los citan
  const shas = health || ai ? listMealPhotoShas(userId) : [];
  // sin los términos tampoco se trata nada: sus runs se cancelan igual (sin purga: lo suyo sigue, para exportarlo o borrarlo)
  if (health || ai || kind === TERMS_CONSENT) cancelAgentRuns(userId);
  const withdrawn = getDb().transaction(() => {
    const closed = withdrawConsent(userId, kind, at) > 0;
    // hevy primero: sus pesos cuentan como suyos y la purga de salud borra el resto
    if (health) recordAudit(userId, 'health.purge', { hevy: purgeHevyData(userId, at), ...purgeHealthData(userId, at) });
    if (ai) recordAudit(userId, 'ai.purge', purgeAiData(userId, at));
    return closed;
  });
  if (connected) recordAudit(userId, 'hevy.disconnect');
  if (shas.length) await mealPhotos().forget(shas);
  return withdrawn;
}
