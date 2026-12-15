// la revisión semanal por titular: su objetivo con los objetivos propios, la petición fija de los lunes, cada
// evaluación con lo que se le envió al agente y lo que devolvió, y sus propuestas. las transiciones son condicionales
// (desde un estado abierto): un envío tardío no reabre una evaluación fallida ni una propuesta ya decidida
import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import {
  DEFAULT_GOAL,
  type AgentOptInKind,
  type Goal,
  type RoutineChangeProposal,
  type TargetsProposal,
  type UserTargets,
  type WeeklyEvaluation,
  type WeeklyProposalKind,
  type WeeklyProposalStatus,
  type WeeklyStatus,
  type WeeklyTrigger,
} from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { agentOptIn, userGoal, users, weeklyEvaluation, weeklyProposal, type UserGoalRow, type WeeklyEvaluationRow, type WeeklyProposalRow, type WeeklySent } from '../db/schema.js';

// ---------- objetivo ----------

export const getUserGoal = (userId: number): UserGoalRow | null => getDb().select().from(userGoal).where(eq(userGoal.userId, userId)).get() ?? null;

export const saveUserGoal = (userId: number, goal: Goal): void => {
  const updatedAt = new Date();
  getDb()
    .insert(userGoal)
    .values({ userId, kind: goal.kind, ratePct: goal.ratePctPerWeek, updatedAt })
    .onConflictDoUpdate({ target: userGoal.userId, set: { kind: goal.kind, ratePct: goal.ratePctPerWeek, updatedAt } })
    .run();
};

/** la propuesta en la versión que vio el titular (su updatedAt) */
export interface SeenProposal {
  id: number;
  updatedAt: number;
}

// sigue propuesta y en la versión vista (el titular va aparte, a la vista en cada query)
export const seenWeeklyProposal = (seen: SeenProposal) =>
  and(eq(weeklyProposal.id, seen.id), eq(weeklyProposal.status, 'proposed'), eq(weeklyProposal.updatedAt, new Date(seen.updatedAt)));

// los objetivos propios (null = volver a los calculados) y, con `proposal`, la que los trajo pasa a confirmada en la
// misma transacción; false si ya no estaba propuesta o cambió desde que se vio
export const saveUserTargets = (userId: number, targets: UserTargets | null, hevy: boolean, proposal: SeenProposal | null = null): boolean =>
  getDb().transaction((tx) => {
    const updatedAt = new Date();
    if (proposal !== null) {
      const moved = tx.update(weeklyProposal).set({ status: 'confirmed', updatedAt }).where(and(eq(weeklyProposal.userId, userId), seenWeeklyProposal(proposal))).run().changes;
      if (!moved) return false;
    }
    tx.insert(userGoal)
      .values({ userId, kind: DEFAULT_GOAL.kind, ratePct: DEFAULT_GOAL.ratePctPerWeek, targets, hevyDerived: hevy, updatedAt })
      .onConflictDoUpdate({ target: userGoal.userId, set: { targets, hevyDerived: hevy, updatedAt } })
      .run();
    return true;
  });

// ---------- petición fija ----------

export const hasAgentOptIn = (userId: number, kind: AgentOptInKind): boolean =>
  getDb()
    .select({ kind: agentOptIn.kind })
    .from(agentOptIn)
    .where(and(eq(agentOptIn.userId, userId), eq(agentOptIn.kind, kind)))
    .get() !== undefined;

// desde cuándo la pidió (null = no la pidió)
export const agentOptInSince = (userId: number, kind: AgentOptInKind): Date | null =>
  getDb()
    .select({ createdAt: agentOptIn.createdAt })
    .from(agentOptIn)
    .where(and(eq(agentOptIn.userId, userId), eq(agentOptIn.kind, kind)))
    .get()?.createdAt ?? null;

export const setAgentOptIn = (userId: number, kind: AgentOptInKind, enabled: boolean): void => {
  if (enabled) getDb().insert(agentOptIn).values({ userId, kind, createdAt: new Date() }).onConflictDoNothing().run();
  else
    getDb()
      .delete(agentOptIn)
      .where(and(eq(agentOptIn.userId, userId), eq(agentOptIn.kind, kind)))
      .run();
};

// quien pidió esa petición fija, con su zona: el lunes de cada uno empieza en su hora local
export const listAgentOptIns = (kind: AgentOptInKind): { userId: number; timezone: string | null }[] =>
  getDb().select({ userId: agentOptIn.userId, timezone: users.timezone }).from(agentOptIn).innerJoin(users, eq(users.id, agentOptIn.userId)).where(eq(agentOptIn.kind, kind)).all();

// ---------- evaluaciones ----------

// null si ya hay una de esa semana (dos peticiones a la vez: la otra la creó)
export const createWeeklyEvaluation = (userId: number, weekStart: string, trigger: WeeklyTrigger): WeeklyEvaluationRow | null => {
  const now = new Date();
  return getDb().insert(weeklyEvaluation).values({ userId, weekStart, trigger, createdAt: now, updatedAt: now }).onConflictDoNothing().returning().get() ?? null;
};

// una fallida vuelve a evaluating desde cero (sin lo enviado, la evaluación ni sus propuestas); null si no estaba fallida
export const reopenWeeklyEvaluation = (userId: number, id: number, trigger: WeeklyTrigger): WeeklyEvaluationRow | null =>
  getDb().transaction((tx) => {
    const row =
      tx
        .update(weeklyEvaluation)
        .set({
          trigger,
          status: 'evaluating',
          runId: null,
          requeued: false,
          attempts: 0,
          sent: null,
          bundleHash: null,
          evaluation: null,
          aiModel: null,
          aiProvider: null,
          reportedAt: null,
          hevyDerived: false,
          updatedAt: new Date(),
        })
        .where(and(eq(weeklyEvaluation.userId, userId), eq(weeklyEvaluation.id, id), eq(weeklyEvaluation.status, 'failed')))
        .returning()
        .get() ?? null;
    if (row)
      tx.delete(weeklyProposal)
        .where(and(eq(weeklyProposal.userId, userId), eq(weeklyProposal.evaluationId, id)))
        .run();
    return row;
  });

export const getWeeklyEvaluation = (userId: number, id: number): WeeklyEvaluationRow | null =>
  getDb()
    .select()
    .from(weeklyEvaluation)
    .where(and(eq(weeklyEvaluation.userId, userId), eq(weeklyEvaluation.id, id)))
    .get() ?? null;

export const getWeeklyEvaluationByWeek = (userId: number, weekStart: string): WeeklyEvaluationRow | null =>
  getDb()
    .select()
    .from(weeklyEvaluation)
    .where(and(eq(weeklyEvaluation.userId, userId), eq(weeklyEvaluation.weekStart, weekStart)))
    .get() ?? null;

// las hechas antes de `weekStart`, de la más reciente a la más antigua; sin `hevy`, solo las que no vieron nada de hevy
export const listPriorEvaluations = (userId: number, weekStart: string, limit: number, { hevy }: { hevy: boolean }): WeeklyEvaluationRow[] =>
  getDb()
    .select()
    .from(weeklyEvaluation)
    .where(
      and(
        eq(weeklyEvaluation.userId, userId),
        eq(weeklyEvaluation.status, 'done'),
        lt(weeklyEvaluation.weekStart, weekStart),
        hevy ? undefined : eq(weeklyEvaluation.hevyDerived, false),
      ),
    )
    .orderBy(desc(weeklyEvaluation.weekStart))
    .limit(limit)
    .all();

const updateEvaluation = (userId: number, id: number, set: Partial<typeof weeklyEvaluation.$inferInsert>, statuses?: readonly WeeklyStatus[]): boolean =>
  getDb()
    .update(weeklyEvaluation)
    .set({ ...set, updatedAt: new Date() })
    .where(and(eq(weeklyEvaluation.userId, userId), eq(weeklyEvaluation.id, id), statuses ? inArray(weeklyEvaluation.status, [...statuses]) : undefined))
    .run().changes > 0;

export const setWeeklyEvaluationRun = (userId: number, id: number, runId: number): void => {
  updateEvaluation(userId, id, { runId });
};

// lo que recibió el agente; hevy_derived es monótona (un envío sin hevy no quita la marca de uno anterior)
export const saveWeeklySent = (userId: number, id: number, sent: WeeklySent, hevy: boolean): void => {
  updateEvaluation(userId, id, { sent, bundleHash: sent.bundle.hash, ...(hevy ? { hevyDerived: true } : {}) });
};

export const markWeeklyEvaluationHevyDerived = (userId: number, id: number): void => {
  updateEvaluation(userId, id, { hevyDerived: true });
};

// un envío que el lint rechazó; devuelve los intentos gastados
export const recordWeeklyAttempt = (userId: number, id: number): number =>
  getDb()
    .update(weeklyEvaluation)
    .set({ attempts: sql`${weeklyEvaluation.attempts} + 1`, updatedAt: new Date() })
    .where(and(eq(weeklyEvaluation.userId, userId), eq(weeklyEvaluation.id, id)))
    .returning({ attempts: weeklyEvaluation.attempts })
    .get()?.attempts ?? 0;

// la evaluación que pasó el lint (sustituye a la anterior del mismo run); false si ya no estaba abierta o el titular ya
// informó de ella (lo que informó no cambia)
export const saveWeeklyEvaluationResult = (userId: number, id: number, evaluation: WeeklyEvaluation, ai: { model: string | null; provider: string | null }): boolean =>
  getDb()
    .update(weeklyEvaluation)
    .set({ evaluation, status: 'done', aiModel: ai.model, aiProvider: ai.provider, updatedAt: new Date() })
    .where(and(eq(weeklyEvaluation.userId, userId), eq(weeklyEvaluation.id, id), inArray(weeklyEvaluation.status, ['evaluating', 'done']), isNull(weeklyEvaluation.reportedAt)))
    .run().changes > 0;

export const setWeeklyEvaluationModel = (userId: number, id: number, model: string): void => {
  updateEvaluation(userId, id, { aiModel: model });
};

export const markWeeklyEvaluationRequeued = (userId: number, id: number): void => {
  updateEvaluation(userId, id, { requeued: true });
};

// pasa a `to` solo desde uno de `from`
export const moveWeeklyEvaluation = (userId: number, id: number, from: readonly WeeklyStatus[], to: WeeklyStatus): boolean => updateEvaluation(userId, id, { status: to }, from);

// solo una hecha, y una vez
export const markWeeklyEvaluationReported = (userId: number, id: number): boolean =>
  getDb()
    .update(weeklyEvaluation)
    .set({ reportedAt: new Date() })
    .where(and(eq(weeklyEvaluation.userId, userId), eq(weeklyEvaluation.id, id), eq(weeklyEvaluation.status, 'done'), sql`${weeklyEvaluation.reportedAt} is null`))
    .run().changes > 0;

// ---------- propuestas ----------

export interface NewWeeklyProposal {
  evaluationId: number;
  kind: WeeklyProposalKind;
  subject: string;
  payload: TargetsProposal | RoutineChangeProposal;
  hevyDerived: boolean;
}

// la última sustituye a la anterior del mismo sujeto mientras siga propuesta; false si el titular ya la decidió. su
// updatedAt crece siempre (es la versión que confirma el titular), también en dos envíos del mismo milisegundo, y
// hevy_derived no se borra: lo que vio hevy una vez lo sigue debiendo a la desconexión
export const upsertWeeklyProposal = (userId: number, proposal: NewWeeklyProposal): boolean => {
  const now = new Date();
  return (
    getDb()
      .insert(weeklyProposal)
      .values({ userId, ...proposal, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [weeklyProposal.evaluationId, weeklyProposal.kind, weeklyProposal.subject],
        set: { payload: proposal.payload, hevyDerived: sql`max(${weeklyProposal.hevyDerived}, ${proposal.hevyDerived ? 1 : 0})`, updatedAt: sql`max(${weeklyProposal.updatedAt} + 1, ${now.getTime()})` },
        setWhere: and(eq(weeklyProposal.userId, userId), eq(weeklyProposal.status, 'proposed')),
      })
      .run().changes > 0
  );
};

export const listWeeklyProposals = (userId: number, evaluationId: number): WeeklyProposalRow[] =>
  getDb()
    .select()
    .from(weeklyProposal)
    .where(and(eq(weeklyProposal.userId, userId), eq(weeklyProposal.evaluationId, evaluationId)))
    .orderBy(weeklyProposal.id)
    .all();

export const getWeeklyProposal = (userId: number, id: number): WeeklyProposalRow | null =>
  getDb()
    .select()
    .from(weeklyProposal)
    .where(and(eq(weeklyProposal.userId, userId), eq(weeklyProposal.id, id)))
    .get() ?? null;

// de propuesta a confirmada o descartada; false si ya estaba decidida o cambió desde que se vio
export const decideWeeklyProposal = (userId: number, seen: SeenProposal, to: Exclude<WeeklyProposalStatus, 'proposed'>): boolean =>
  getDb().update(weeklyProposal).set({ status: to, updatedAt: new Date() }).where(and(eq(weeklyProposal.userId, userId), seenWeeklyProposal(seen))).run().changes > 0;
