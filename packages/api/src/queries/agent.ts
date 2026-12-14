// lo de los agentes por titular: los alimentos que vio cada run (la base de propose_meal), las respuestas en texto
// plano, los avisos de vinculación y la purga de lo generado por ia al retirar su consentimiento
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { DeletionScope, FoodRef } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { agentFoodRef, agentReply, deletionLedger, mealEstimate, runnerNotice, type RunnerNoticeRow } from '../db/schema.js';
import { DELETION_SUBJECT_USER_PREFIX, type AuditCounts } from '../constants.js';

const AI_SCOPE: DeletionScope = 'ai';

export const recordAgentFoodRefs = (userId: number, runId: number, refs: readonly FoodRef[]): void => {
  if (!refs.length) return;
  const seenAt = new Date();
  getDb()
    .insert(agentFoodRef)
    .values([...new Set(refs)].map((foodRef) => ({ userId, runId, foodRef, seenAt })))
    .onConflictDoNothing()
    .run();
};

// de `refs`, las que el run vio
export const listGroundedFoodRefs = (userId: number, runId: number, refs: readonly string[]): Set<string> =>
  new Set(
    refs.length
      ? getDb()
          .select({ foodRef: agentFoodRef.foodRef })
          .from(agentFoodRef)
          .where(and(eq(agentFoodRef.userId, userId), eq(agentFoodRef.runId, runId), inArray(agentFoodRef.foodRef, [...refs])))
          .all()
          .map((row) => row.foodRef)
      : [],
  );

export const addAgentReply = (userId: number, runId: number, body: string): void => {
  getDb().insert(agentReply).values({ userId, runId, body, createdAt: new Date() }).run();
};

export const getLatestAgentReply = (userId: number, runId: number): string | null =>
  getDb()
    .select({ body: agentReply.body })
    .from(agentReply)
    .where(and(eq(agentReply.userId, userId), eq(agentReply.runId, runId)))
    .orderBy(desc(agentReply.id))
    .get()?.body ?? null;

// true si es la primera vez que se ve esa máquina
export const createRunnerNotice = (userId: number, runnerId: number, label: string | null): boolean =>
  getDb().insert(runnerNotice).values({ userId, runnerId, label, createdAt: new Date() }).onConflictDoNothing().run().changes > 0;

export const listRunnerNotices = (userId: number): RunnerNoticeRow[] =>
  getDb()
    .select()
    .from(runnerNotice)
    .where(and(eq(runnerNotice.userId, userId), isNull(runnerNotice.dismissedAt)))
    .orderBy(desc(runnerNotice.id))
    .all();

export const dismissRunnerNotice = (userId: number, id: number): boolean =>
  getDb()
    .update(runnerNotice)
    .set({ dismissedAt: new Date() })
    .where(and(eq(runnerNotice.userId, userId), eq(runnerNotice.id, id), isNull(runnerNotice.dismissedAt)))
    .run().changes > 0;

// la máquina ya no está vinculada: su aviso sobra
export const deleteRunnerNotices = (userId: number, runnerId: number): void => {
  getDb()
    .delete(runnerNotice)
    .where(and(eq(runnerNotice.userId, userId), eq(runnerNotice.runnerId, runnerId)))
    .run();
};

/** lo que generó la ia para el titular (estimaciones con su propuesta, alimentos vistos, respuestas) y su apunte en el
 *  ledger de borrados; las comidas ya confirmadas son del titular y se quedan */
export const purgeAiData = (userId: number): AuditCounts =>
  getDb().transaction((tx) => {
    const counts = {
      mealEstimates: tx.delete(mealEstimate).where(eq(mealEstimate.userId, userId)).run().changes,
      agentFoodRefs: tx.delete(agentFoodRef).where(eq(agentFoodRef.userId, userId)).run().changes,
      agentReplies: tx.delete(agentReply).where(eq(agentReply.userId, userId)).run().changes,
    };
    tx.insert(deletionLedger).values({ subject: `${DELETION_SUBJECT_USER_PREFIX}${userId}`, scope: AI_SCOPE, at: new Date() }).run();
    return counts;
  });
