// lo de los agentes por titular: los alimentos que vio cada run (la base de propose_meal), las respuestas en texto
// plano, los avisos de vinculación, la marca de hevy de un run y la purga de lo generado por ia al retirar su
// consentimiento (con los runs del kit: su input, su resultado y su feed; las revisiones semanales y la petición fija)
import { and, desc, eq, inArray, isNotNull, isNull, lt, notInArray } from 'drizzle-orm';
import { AGENT_RUN_EVENT_KIND } from '@platform/runner-protocol';
import { RUN_ACTIVE_STATUSES } from '@platform/runner-host';
import type { DeletionScope, FoodRef } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import {
  agentFoodRef,
  agentOptIn,
  agentReply,
  deletionLedger,
  mealEstimate,
  mealPhoto,
  oauthAccessToken,
  oauthClient,
  oauthCode,
  oauthRefreshToken,
  rhEvent,
  rhRun,
  rhRunner,
  routineProposal,
  runnerClient,
  runnerNotice,
  weeklyEvaluation,
  weeklyProposal,
  workoutEvaluation,
  type RunnerNoticeRow,
} from '../db/schema.js';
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

// false si el run ya respondió (una por run)
export const addAgentReply = (userId: number, runId: number, body: string): boolean =>
  getDb().insert(agentReply).values({ userId, runId, body, createdAt: new Date() }).onConflictDoNothing().run().changes > 0;

export const getAgentReply = (userId: number, runId: number): string | null =>
  getDb()
    .select({ body: agentReply.body })
    .from(agentReply)
    .where(and(eq(agentReply.userId, userId), eq(agentReply.runId, runId)))
    .get()?.body ?? null;

// monótona: un run que ya le dio al agente un dato de hevy lo borra la purga de la desconexión
export const markRunHevyDerived = (userId: number, runId: number): void => {
  getDb()
    .update(rhRun)
    .set({ hevyDerived: true })
    .where(and(eq(rhRun.userId, userId), eq(rhRun.id, runId), eq(rhRun.hevyDerived, false)))
    .run();
};

// las últimas tool calls del feed de un run (solo su seq y el nombre que subió el daemon; nunca su body, que lleva un
// resumen de los argumentos), de la más antigua a la más reciente
export const listRunToolEvents = (userId: number, runId: number, limit: number): { seq: number; tool: string }[] =>
  getDb()
    .select({ seq: rhEvent.seq, tool: rhEvent.tool })
    .from(rhEvent)
    .where(and(eq(rhEvent.userId, userId), eq(rhEvent.runId, runId), eq(rhEvent.kind, AGENT_RUN_EVENT_KIND.tool), isNotNull(rhEvent.tool)))
    .orderBy(desc(rhEvent.seq))
    .limit(limit)
    .all()
    .flatMap(({ seq, tool }) => (tool ? [{ seq, tool }] : []))
    .reverse();

// al arrancar: los titulares con runs vivos, para re-mirar su consentimiento (uno que caducó por versión no canceló)
export const listUsersWithActiveRuns = (): number[] =>
  getDb()
    .selectDistinct({ userId: rhRun.userId })
    .from(rhRun)
    .where(inArray(rhRun.status, [...RUN_ACTIVE_STATUSES]))
    .all()
    .map((row) => row.userId);

// retención: lo que vio o respondió un run vive lo que el run (el kit purga sus runs cerrados a la misma edad)
export const pruneAgentRunRows = (before: Date): number =>
  getDb().delete(agentFoodRef).where(lt(agentFoodRef.seenAt, before)).run().changes + getDb().delete(agentReply).where(lt(agentReply.createdAt, before)).run().changes;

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

// el cliente dcr de una máquina que el titular vinculó (lo apunta el evento de máquina, vinculada o no)
export const recordRunnerClient = (userId: number, clientId: string): void => {
  getDb().insert(runnerClient).values({ userId, clientId }).onConflictDoNothing().run();
};

// los clientes dcr del titular: en los que tiene codes o tokens (un consent que nunca llegó a reclamar también), los
// de sus máquinas vinculadas y los de las que ya desvinculó. el borrado de la cuenta revoca cada uno
export const listOAuthClientIds = (userId: number): string[] => [
  ...new Set(
    [
      ...getDb().selectDistinct({ id: oauthCode.clientId }).from(oauthCode).where(eq(oauthCode.userId, userId)).all(),
      ...getDb().selectDistinct({ id: oauthAccessToken.clientId }).from(oauthAccessToken).where(eq(oauthAccessToken.userId, userId)).all(),
      ...getDb().selectDistinct({ id: oauthRefreshToken.clientId }).from(oauthRefreshToken).where(eq(oauthRefreshToken.userId, userId)).all(),
      ...getDb().select({ id: rhRunner.clientId }).from(rhRunner).where(eq(rhRunner.userId, userId)).all(),
      ...getDb().select({ id: runnerClient.clientId }).from(runnerClient).where(eq(runnerClient.userId, userId)).all(),
    ].map((row) => row.id),
  ),
];

// de `clientIds`, los clientes dcr sin codes, tokens ni máquina de nadie (un cliente se comparte entre titulares): se
// borran con su nombre autodeclarado; devuelve cuántos
export const deleteOrphanOAuthClients = (clientIds: readonly string[]): number =>
  clientIds.length
    ? getDb()
        .delete(oauthClient)
        .where(
          and(
            inArray(oauthClient.clientId, [...clientIds]),
            notInArray(oauthClient.clientId, getDb().select({ id: oauthCode.clientId }).from(oauthCode)),
            notInArray(oauthClient.clientId, getDb().select({ id: oauthAccessToken.clientId }).from(oauthAccessToken)),
            notInArray(oauthClient.clientId, getDb().select({ id: oauthRefreshToken.clientId }).from(oauthRefreshToken)),
            notInArray(oauthClient.clientId, getDb().select({ id: rhRunner.clientId }).from(rhRunner)),
          ),
        )
        .run().changes
    : 0;

/** lo que generó la ia para el titular (estimaciones con su foto y su propuesta, alimentos vistos, respuestas, los runs
 *  del kit con sus segmentos, feed, mensajes y preguntas en cascada, las revisiones semanales con sus propuestas y su
 *  escritura en hevy, las evaluaciones de entrenos y las peticiones fijas) y su apunte en el ledger de borrados; las comidas ya confirmadas,
 *  los objetivos que el titular aceptó y lo ya escrito en su rutina de hevy son suyos y se quedan. los runs vivos se
 *  cancelan antes (revoke.ts), con sus tokens */
export const purgeAiData = (userId: number, at = new Date()): AuditCounts =>
  getDb().transaction((tx) => {
    const counts = {
      mealPhotos: tx.delete(mealPhoto).where(eq(mealPhoto.userId, userId)).run().changes,
      mealEstimates: tx.delete(mealEstimate).where(eq(mealEstimate.userId, userId)).run().changes,
      agentRuns: tx.delete(rhRun).where(eq(rhRun.userId, userId)).run().changes,
      agentFoodRefs: tx.delete(agentFoodRef).where(eq(agentFoodRef.userId, userId)).run().changes,
      agentReplies: tx.delete(agentReply).where(eq(agentReply.userId, userId)).run().changes,
      // las escrituras en hevy de propuestas semanales, antes que ellas (la cascada no se contaría)
      routineProposals: tx.delete(routineProposal).where(and(eq(routineProposal.userId, userId), eq(routineProposal.source, 'agent'))).run().changes,
      weeklyProposals: tx.delete(weeklyProposal).where(eq(weeklyProposal.userId, userId)).run().changes,
      weeklyEvaluations: tx.delete(weeklyEvaluation).where(eq(weeklyEvaluation.userId, userId)).run().changes,
      workoutEvaluations: tx.delete(workoutEvaluation).where(eq(workoutEvaluation.userId, userId)).run().changes,
      optIns: tx.delete(agentOptIn).where(eq(agentOptIn.userId, userId)).run().changes,
    };
    tx.insert(deletionLedger).values({ subject: `${DELETION_SUBJECT_USER_PREFIX}${userId}`, scope: AI_SCOPE, at }).onConflictDoNothing().run();
    return counts;
  });
