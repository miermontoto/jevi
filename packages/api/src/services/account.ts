// la cuenta del titular entera (j7a): su exportación en json y su borrado.
// - exportación: export/1, un documento con cada tabla suya (queries/export.ts) escrito por páginas de filas, así que
//   la memoria no crece con la cuenta y cada página cede el bucle de eventos (sqlite es síncrono)
// - borrado, en un orden que no deja nada a medias: (1) cancelar los runs vivos y desvincular las máquinas, que revoca
//   sus credenciales; (2) revocar en oauth-as lo que quede del titular (un consent que nunca reclamó); (3-5) en una
//   transacción, desconectar hevy (sus tokens sellados se borran: hevy no tiene revocación), purgar salud, hevy e ia
//   (biblioteca y fotos incluidas) y borrar sus sesiones y su fila, cada borrado en el ledger con el mismo instante;
//   (6) sus clientes dcr (los de codes y tokens, los de sus máquinas y los de las que ya desvinculó) que ya no use
//   nadie, con el nombre de máquina que declararon; (7) los blobs de sus fotos que ya no cita nadie, tras confirmar (el
//   barrido recoge los que falten). (1) y (2) solo cortan acceso y se repiten sin daño; si la transacción falla, no se
//   borró nada y el titular puede reintentar
import { getTableName } from 'drizzle-orm';
import { ACCOUNT_EXPORT_FORMAT } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { deleteOrphanOAuthClients, listOAuthClientIds, purgeAiData } from '../queries/agent.js';
import { EXPORT_TABLES, exportPage, type ExportTable } from '../queries/export.js';
import { purgeHealthData } from '../queries/health.js';
import { purgeHevyData } from '../queries/hevy.js';
import { listMealPhotoShas } from '../queries/meal-photos.js';
import { deleteUserAccount } from '../queries/users.js';
import { mealPhotos } from './agent/photos.js';
import { revokeAgentAccess } from './agent/revoke.js';
import { runnerOAuth } from './agent/runner.js';
import { APP_NAME, EXPORT_PAGE_ROWS, VERSION } from '../constants.js';

const SEPARATOR = ',';

/** el documento export/1 del titular, por trozos: cabecera, cada tabla por su nombre sql con sus filas por páginas, y
 *  el cierre */
export function* exportAccount(userId: number, now = new Date()): Generator<string> {
  const header = { format: ACCOUNT_EXPORT_FORMAT, app: APP_NAME, version: VERSION, exportedAt: now.toISOString(), userId };
  yield `${JSON.stringify(header).slice(0, -1)},"tables":{`;
  for (const [i, name] of (Object.keys(EXPORT_TABLES) as ExportTable[]).entries()) {
    yield `${i ? SEPARATOR : ''}${JSON.stringify(getTableName(EXPORT_TABLES[name]))}:[`;
    let after: readonly unknown[] | null = null;
    for (let first = true; first || after !== null; first = false) {
      const page = exportPage(userId, name, after, EXPORT_PAGE_ROWS);
      if (page.rows.length) yield `${first ? '' : SEPARATOR}${page.rows.map((row) => JSON.stringify(row)).join(SEPARATOR)}`;
      after = page.rows.length === EXPORT_PAGE_ROWS ? page.last : null;
    }
    yield ']';
  }
  yield '}}';
}

/** borra la cuenta y todo lo suyo (el orden, arriba); `at` es el instante de sus apuntes en el ledger */
export async function deleteAccount(userId: number, at = new Date()): Promise<void> {
  // los blobs de sus fotos y sus clientes dcr, antes de que se borren las filas que los citan
  const shas = listMealPhotoShas(userId);
  const clientIds = listOAuthClientIds(userId);
  revokeAgentAccess(userId);
  clientIds.forEach((clientId) => runnerOAuth.tokens.revokeClient(userId, clientId));
  getDb().transaction(() => {
    // hevy primero: sus pesos cuentan como suyos y la purga de salud borra el resto
    purgeHevyData(userId, at);
    purgeHealthData(userId, at);
    purgeAiData(userId, at);
    deleteUserAccount(userId, at);
  });
  // tras la cascada (sin host instalado, sus máquinas se van con la cuenta): los que ya no tienen nada de nadie
  deleteOrphanOAuthClients(clientIds);
  if (shas.length) await mealPhotos().forget(shas);
}
