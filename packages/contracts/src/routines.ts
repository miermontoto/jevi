// la escritura de rutinas en hevy (j6a): propuestas de cambio sobre un ejercicio de una rutina, del código (doble
// progresión, para todos y sin ia) o del agente (la revisión semanal, solo con la puerta de ia de hevy). nada cambia en
// hevy hasta que el titular la aplica, y solo pesos, rangos de repeticiones y descanso
import type { ProgressionAction } from './metrics.js';

export const ROUTINE_PROPOSAL_SOURCES = ['code', 'agent'] as const;
export type RoutineProposalSource = (typeof ROUTINE_PROPOSAL_SOURCES)[number];

// superseded: la rutina cambió en hevy desde la propuesta (o ya no está) y no se tocó; failed: no se aplicó o no se pudo
// comprobar (ROUTINE_FAILURES)
export const ROUTINE_PROPOSAL_STATUSES = ['proposed', 'applied', 'dismissed', 'superseded', 'failed'] as const;
export type RoutineProposalStatus = (typeof ROUTINE_PROPOSAL_STATUSES)[number];

// hevy rechazó el PUT, el re-GET no lo refleja (la rutina no se movió), una rutina con una forma que jevi no conoce (o
// sin sus notas), un cambio que no se puede escribir sin tocar más de lo que dice o fuera de sus límites, hevy lo
// aceptó pero el re-GET falló, o la rutina se movió pero no es lo que se envió (drift)
export const ROUTINE_FAILURES = ['rejected', 'not_landed', 'shape', 'unsupported', 'unverified', 'drift'] as const;
export type RoutineFailure = (typeof ROUTINE_FAILURES)[number];

// lo que cambia en las series efectivas del ejercicio (normal y fallo) y en su descanso; null = igual. el estado de antes
// tiene la misma forma: el mayor peso de esas series, su rango (menor inicio, mayor final) y el descanso
export interface RoutineChange {
  weightKg: number | null;
  repMin: number | null;
  repMax: number | null;
  restSeconds: number | null;
}

export interface RoutineEvidenceSet {
  weightKg: number | null;
  reps: number | null;
  rpe: number | null;
}

export interface RoutineEvidenceSession {
  date: string;
  sets: RoutineEvidenceSet[];
}

// por qué: las dos sesiones de la doble progresión (sus series efectivas) o el motivo del agente
export type RoutineEvidence = { kind: 'progression'; action: ProgressionAction; sessions: RoutineEvidenceSession[] } | { kind: 'agent'; reason: string };

// updatedAt: la versión que se vio; aplicar o descartar la manda (RoutineProposalDecision) y una más nueva es 409
export interface RoutineProposalView {
  id: number;
  source: RoutineProposalSource;
  status: RoutineProposalStatus;
  failure: RoutineFailure | null;
  routineId: string;
  routineTitle: string | null;
  exerciseId: string;
  exerciseTitle: string | null;
  change: RoutineChange;
  before: RoutineChange;
  evidence: RoutineEvidence;
  // abrir la rutina en hevy
  url: string;
  updatedAt: number;
  appliedAt: number | null;
}

export interface RoutineProposalsResponse {
  proposals: RoutineProposalView[];
}

export interface RoutineProposalDecision {
  updatedAt: number;
}

// por qué no se pudo aplicar ahora (no cambia nada: se puede reintentar): hevy no responde, hevy desconectado o roto, la
// puerta de ia de hevy cerrada para una propuesta del agente, o la escritura en hevy apagada en este servidor
// (HEVY_ROUTINE_WRITE). el tope de PUTs es rate_limited
export const ROUTINE_ERRORS = { hevyUnavailable: 'hevy_unavailable', hevyDisconnected: 'hevy_disconnected', hevyGate: 'hevy_gate', writeOff: 'hevy_write_off' } as const;
export type RoutineError = (typeof ROUTINE_ERRORS)[keyof typeof ROUTINE_ERRORS];
