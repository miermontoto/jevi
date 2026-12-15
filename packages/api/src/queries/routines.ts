// las propuestas de cambio de rutina por titular (j6a). lo que lleva datos de hevy (regenerar las de código, crear la de
// una propuesta semanal confirmada, cerrar una aplicación con la rutina que devolvió hevy) va en una transacción que
// comprueba el enlace: una sync o una aplicación en vuelo no escriben nada tras una desconexión. aplicar y descartar son
// transiciones desde proposed en la versión vista (updatedAt): un clic repetido o tardío no reescribe una decidida
import { and, desc, eq, gte, inArray, notInArray, or, sql } from 'drizzle-orm';
import type { RoutineChange, RoutineEvidence, RoutineFailure, RoutineProposalSource, RoutineProposalStatus } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { hevyRoutine, routineProposal, weeklyProposal, type RoutineProposalRow } from '../db/schema.js';
import { assertLinked, type Tx } from './hevy.js';
import { seenWeeklyProposal, type SeenProposal } from './weekly.js';

export interface NewRoutineProposal {
  routineId: string;
  routineTitle: string | null;
  exerciseId: string;
  exerciseTitle: string | null;
  basis: string;
  change: RoutineChange;
  before: RoutineChange;
  evidence: RoutineEvidence;
  baseUpdatedAt: Date | null;
}

const PROPOSED: RoutineProposalStatus = 'proposed';
const CODE: RoutineProposalSource = 'code';
const keyOf = (row: { routineId: string; exerciseId: string; basis: string }) => JSON.stringify([row.routineId, row.exerciseId, row.basis]);

// sigue propuesta y en la versión vista (el titular va aparte, a la vista en cada query)
const seenVersion = (seen: SeenProposal) => and(eq(routineProposal.id, seen.id), eq(routineProposal.status, PROPOSED), eq(routineProposal.updatedAt, new Date(seen.updatedAt)));

// las de código del titular pasan a ser `candidates`: las nuevas entran; una que sigue propuesta y cambió (la rutina se
// releyó, se editó el entreno) se refresca y su updatedAt crece (es la versión que aplica el titular); las propuestas que
// ya no tocan se borran (nadie las decidió). las decididas se quedan y bloquean volver a proponer lo mismo. `busy`, las
// que se están aplicando, no se tocan
export const saveCodeRoutineProposals = (userId: number, hevyUserId: string, candidates: readonly NewRoutineProposal[], busy: readonly number[]): void =>
  getDb().transaction((tx) => {
    assertLinked(userId, hevyUserId, tx);
    const now = new Date();
    const fresh = sql`(${routineProposal.change} is not excluded.change or ${routineProposal.before} is not excluded.before_state or ${routineProposal.evidence} is not excluded.evidence or ${routineProposal.baseUpdatedAt} is not excluded.base_updated_at)`;
    candidates.forEach((candidate) =>
      tx
        .insert(routineProposal)
        .values({ userId, source: CODE, ...candidate, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: [routineProposal.userId, routineProposal.routineId, routineProposal.exerciseId, routineProposal.basis],
          set: {
            routineTitle: sql`excluded.routine_title`,
            exerciseTitle: sql`excluded.exercise_title`,
            change: sql`excluded.change`,
            before: sql`excluded.before_state`,
            evidence: sql`excluded.evidence`,
            baseUpdatedAt: sql`excluded.base_updated_at`,
            updatedAt: sql`max(${routineProposal.updatedAt} + 1, ${now.getTime()})`,
          },
          setWhere: and(eq(routineProposal.status, PROPOSED), busy.length ? notInArray(routineProposal.id, [...busy]) : undefined, fresh),
        })
        .run(),
    );
    const wanted = new Set(candidates.map(keyOf));
    const stale = tx
      .select({ id: routineProposal.id, routineId: routineProposal.routineId, exerciseId: routineProposal.exerciseId, basis: routineProposal.basis })
      .from(routineProposal)
      .where(and(eq(routineProposal.userId, userId), eq(routineProposal.source, CODE), eq(routineProposal.status, PROPOSED)))
      .all()
      .filter((row) => !wanted.has(keyOf(row)) && !busy.includes(row.id))
      .map((row) => row.id);
    if (stale.length)
      tx.delete(routineProposal)
        .where(and(eq(routineProposal.userId, userId), inArray(routineProposal.id, stale)))
        .run();
  });

// las de un origen: las propuestas y las decididas desde `since`, primero las propuestas y luego la más reciente
export const listRoutineProposals = (userId: number, source: RoutineProposalSource, since: Date): RoutineProposalRow[] =>
  getDb()
    .select()
    .from(routineProposal)
    .where(and(eq(routineProposal.userId, userId), eq(routineProposal.source, source), or(eq(routineProposal.status, PROPOSED), gte(routineProposal.updatedAt, since))))
    .orderBy(sql`${routineProposal.status} = ${PROPOSED} desc`, desc(routineProposal.updatedAt))
    .all();

export const getRoutineProposal = (userId: number, id: number): RoutineProposalRow | null =>
  getDb()
    .select()
    .from(routineProposal)
    .where(and(eq(routineProposal.userId, userId), eq(routineProposal.id, id)))
    .get() ?? null;

// la escritura en hevy de una propuesta semanal
export const getRoutineProposalOfWeekly = (userId: number, weeklyProposalId: number): RoutineProposalRow | null =>
  getDb()
    .select()
    .from(routineProposal)
    .where(and(eq(routineProposal.userId, userId), eq(routineProposal.weeklyProposalId, weeklyProposalId)))
    .get() ?? null;

// confirmar la propuesta semanal vista crea su escritura (del agente); con `failure`, ya cerrada (un cambio que no se
// puede escribir). null si la semanal ya no estaba propuesta o cambió desde que se vio
export const createAgentRoutineProposal = (userId: number, hevyUserId: string, seen: SeenProposal, proposal: NewRoutineProposal, failure: RoutineFailure | null): RoutineProposalRow | null =>
  getDb().transaction((tx) => {
    assertLinked(userId, hevyUserId, tx);
    const now = new Date();
    const moved = tx.update(weeklyProposal).set({ status: 'confirmed', updatedAt: now }).where(and(eq(weeklyProposal.userId, userId), seenWeeklyProposal(seen))).run().changes;
    if (!moved) return null;
    return tx
      .insert(routineProposal)
      .values({ userId, source: 'agent', weeklyProposalId: seen.id, ...proposal, ...(failure ? { status: 'failed' as const, failure } : {}), createdAt: now, updatedAt: now })
      .returning()
      .get();
  });

export interface RoutineOutcome {
  status: Exclude<RoutineProposalStatus, 'proposed' | 'dismissed'>;
  failure: RoutineFailure | null;
  // la rutina como la tiene hevy ahora (el GET que lo comprobó), si se leyó: se guarda en la copia de la sync y, si es
  // el re-GET de un PUT (`verified`), en la propuesta
  routine: { id: string; title: string | null; updatedAt: Date; payloadJson: string } | null;
  verified: boolean;
}

type RoutineCopy = NonNullable<RoutineOutcome['routine']>;
const saveRoutineCopy = (userId: number, routine: RoutineCopy, now: Date, tx: Tx) =>
  tx
    .update(hevyRoutine)
    .set({ title: routine.title, updatedAt: routine.updatedAt, payloadJson: routine.payloadJson, syncedAt: now })
    .where(and(eq(hevyRoutine.userId, userId), eq(hevyRoutine.id, routine.id)))
    .run();

// la rutina del GET de justo antes del PUT, sin mover la versión vista; false si la propuesta ya no está propuesta
export const recordRoutineBefore = (userId: number, hevyUserId: string, id: number, payloadJson: string): boolean =>
  getDb().transaction((tx) => {
    assertLinked(userId, hevyUserId, tx);
    return (
      tx
        .update(routineProposal)
        .set({ hevyBeforeJson: payloadJson })
        .where(and(eq(routineProposal.userId, userId), eq(routineProposal.id, id), eq(routineProposal.status, PROPOSED)))
        .run().changes > 0
    );
  });

// cierra una aplicación; false si ya no estaba propuesta en la versión vista (la copia de la rutina se refresca igual)
export const finishRoutineProposal = (userId: number, hevyUserId: string, seen: SeenProposal, { status, failure, routine, verified }: RoutineOutcome): boolean =>
  getDb().transaction((tx) => {
    assertLinked(userId, hevyUserId, tx);
    const now = new Date();
    if (routine) saveRoutineCopy(userId, routine, now, tx);
    return (
      tx
        .update(routineProposal)
        .set({
          status,
          failure,
          ...(status === 'applied' ? { appliedAt: now } : {}),
          ...(verified && routine ? { hevyResponseJson: routine.payloadJson } : {}),
          updatedAt: sql`max(${routineProposal.updatedAt} + 1, ${now.getTime()})`,
        })
        .where(and(eq(routineProposal.userId, userId), seenVersion(seen)))
        .run().changes > 0
    );
  });


// de propuesta a descartada; false si ya estaba decidida o cambió desde que se vio
export const dismissRoutineProposalRow = (userId: number, seen: SeenProposal): boolean =>
  getDb()
    .update(routineProposal)
    .set({ status: 'dismissed', updatedAt: sql`max(${routineProposal.updatedAt} + 1, ${Date.now()})` })
    .where(and(eq(routineProposal.userId, userId), seenVersion(seen)))
    .run().changes > 0;

/** operador (restore-routine): una propuesta por su id, de cualquier titular */
export const getRoutineProposalForOperator = (id: number): RoutineProposalRow | undefined => getDb().select().from(routineProposal).where(eq(routineProposal.id, id)).get();

// la copia de la sync tras restaurar una rutina (la propuesta no cambia)
export const saveRestoredRoutine = (userId: number, hevyUserId: string, routine: RoutineCopy): void =>
  getDb().transaction((tx) => {
    assertLinked(userId, hevyUserId, tx);
    saveRoutineCopy(userId, routine, new Date(), tx);
  });
