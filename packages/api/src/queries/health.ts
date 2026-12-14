// purga de lo registrado a mano con el consentimiento de salud: comidas y sus líneas, estado de los días, alimentos
// propios, escaneos vistos, pesos y el perfil corporal (columnas de users). va tras purgeHevyData en la misma
// transacción (los pesos de hevy ya no están: borra los que queden, de cualquier origen). off_product es compartido y
// no se toca
import { and, eq, isNotNull, or } from 'drizzle-orm';
import type { DeletionScope } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { dayLog, deletionLedger, meal, mealItem, offSeen, userFood, users, weightEntry } from '../db/schema.js';
import { DELETION_SUBJECT_USER_PREFIX, type AuditCounts } from '../constants.js';

const HEALTH_SCOPE: DeletionScope = 'health';

/** borra lo del titular y lo apunta en el ledger de borrados; devuelve las filas borradas por tabla */
export const purgeHealthData = (userId: number): AuditCounts =>
  getDb().transaction((tx) => {
    // las líneas antes que sus comidas: el cascade no contaría las suyas
    const counts = {
      mealItems: tx.delete(mealItem).where(eq(mealItem.userId, userId)).run().changes,
      meals: tx.delete(meal).where(eq(meal.userId, userId)).run().changes,
      dayLogs: tx.delete(dayLog).where(eq(dayLog.userId, userId)).run().changes,
      userFoods: tx.delete(userFood).where(eq(userFood.userId, userId)).run().changes,
      offSeen: tx.delete(offSeen).where(eq(offSeen.userId, userId)).run().changes,
      weights: tx.delete(weightEntry).where(eq(weightEntry.userId, userId)).run().changes,
      // el perfil del prior del tdee (sexo, nacimiento y altura) vive en users: se vacía, y cuenta 1 si había algo
      bodyProfile: tx
        .update(users)
        .set({ bmrSex: null, birthYear: null, heightCm: null })
        .where(and(eq(users.id, userId), or(isNotNull(users.bmrSex), isNotNull(users.birthYear), isNotNull(users.heightCm))))
        .run().changes,
    };
    tx.insert(deletionLedger).values({ subject: `${DELETION_SUBJECT_USER_PREFIX}${userId}`, scope: HEALTH_SCOPE, at: new Date() }).run();
    return counts;
  });
