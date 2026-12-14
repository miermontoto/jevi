// pesos por titular. un peso por día y origen (unique user, fecha, origen); el que cuenta cada día es el de más
// precedencia (manual > dispositivo > hevy). los manuales no llevan hevy_derived: la purga de hevy no los toca
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { MANUAL_WEIGHT_SOURCE, WEIGHT_PRECEDENCE, type WeightEntryView } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { weightEntry } from '../db/schema.js';

// el peso que cuenta de cada día entre `from` y `to` (incluidos), por fecha. sin `hevy`, los de hevy se descartan
// antes de elegir (la puerta de ia de hevy): un día con solo el de hevy no sale
export function listEffectiveWeights(userId: number, from: string, to: string, { hevy = true }: { hevy?: boolean } = {}): WeightEntryView[] {
  const rows = getDb()
    .select({ date: weightEntry.localDate, kg: weightEntry.kg, fatPct: weightEntry.fatPct, source: weightEntry.source })
    .from(weightEntry)
    .where(
      and(
        eq(weightEntry.userId, userId),
        gte(weightEntry.localDate, from),
        lte(weightEntry.localDate, to),
        hevy ? undefined : eq(weightEntry.hevyDerived, false),
      ),
    )
    .orderBy(asc(weightEntry.localDate))
    .all();
  const byDate = new Map<string, WeightEntryView>();
  rows.forEach((row) => {
    const current = byDate.get(row.date);
    if (!current || WEIGHT_PRECEDENCE[row.source] < WEIGHT_PRECEDENCE[current.source]) byDate.set(row.date, row);
  });
  return [...byDate.values()];
}

export const upsertManualWeight = (userId: number, localDate: string, kg: number, fatPct: number | null): void => {
  const updatedAt = new Date();
  getDb()
    .insert(weightEntry)
    .values({ userId, localDate, kg, fatPct, source: MANUAL_WEIGHT_SOURCE, hevyDerived: false, updatedAt })
    .onConflictDoUpdate({ target: [weightEntry.userId, weightEntry.localDate, weightEntry.source], set: { kg, fatPct, updatedAt } })
    .run();
};

// solo el manual: el de hevy de ese día (si lo hay) vuelve a contar
export const deleteManualWeight = (userId: number, localDate: string): boolean =>
  getDb()
    .delete(weightEntry)
    .where(and(eq(weightEntry.userId, userId), eq(weightEntry.localDate, localDate), eq(weightEntry.source, MANUAL_WEIGHT_SOURCE)))
    .run().changes > 0;
