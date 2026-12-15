// la revisión semanal con el agente del titular (plan §9): una evaluación por semana iso cerrada y su run de clase
// weekly nacen juntos (sin runner confirmado, sin consentimiento de ia o pasado el cupo, ninguno). pedirla otra vez
// devuelve la misma sin gastar cupo; una fallida se reabre con el botón. el lunes la pide la petición fija, salvo bajo
// HEVY_AI_APPROVAL on_demand (solo el botón). el agente la escribe con submit_evaluation (lint en código) y propone
// objetivos y cambios de rutina que el titular confirma (solo los de una hecha de la última semana cerrada, en la versión
// que vio) o descarta: los objetivos por el mismo camino que a mano, con el tope de paso frente a los vigentes
import { RUN_ACTIVE_STATUSES, RUN_STATUS } from '@platform/runner-host';
import {
  addDays,
  AGENT_ERRORS,
  DEFAULT_TIMEZONE,
  HEALTH_DATA_CONSENT,
  localDate,
  weekStartOf,
  type AgentError,
  type RoutineChangeProposal,
  type TargetIssue,
  type TargetsProposal,
  type WeeklyEvaluationView,
  type WeeklyProposalView,
  type WeeklyStatusResponse,
  type WeeklyTrigger,
} from '@jevi/contracts';
import { config } from '../../config.js';
import { countAuditSince, recordAudit } from '../../queries/audit.js';
import { hasActiveConsent } from '../../queries/consents.js';
import { getUser } from '../../queries/users.js';
import {
  createWeeklyEvaluation,
  decideWeeklyProposal,
  getWeeklyEvaluation,
  getWeeklyEvaluationByWeek,
  getWeeklyProposal,
  hasAgentOptIn,
  listAgentOptIns,
  listWeeklyProposals,
  markWeeklyEvaluationReported,
  moveWeeklyEvaluation,
  reopenWeeklyEvaluation,
  setWeeklyEvaluationRun,
  type SeenProposal,
} from '../../queries/weekly.js';
import { getRoutineProposalOfWeekly } from '../../queries/routines.js';
import { setUserTargets } from '../metrics.js';
import { confirmAgentRoutineChange, routineProposalView, storedRoutine } from '../routines.js';
import { exerciseState } from '../hevy/routine-body.js';
import type { WeeklyEvaluationRow, WeeklyProposalRow } from '../../db/schema.js';
import { AGENT_KIND, WEEKLY, type RoutineApplyError } from '../../constants.js';
import { agentReady } from './meal-estimates.js';
import { agentHost, type AgentRun } from './host.js';

const CLOSED_RUN: ReadonlySet<string> = new Set([RUN_STATUS.failed, RUN_STATUS.canceled]);
const WEEK_LAST_DAY = 6;
const DAYS_PER_WEEK = 7;
const HOUR_LOCALE = 'en-GB';

const timezoneOf = (userId: number): string => getUser(userId)?.timezone ?? DEFAULT_TIMEZONE;

const proposalView = (row: WeeklyProposalRow): WeeklyProposalView => {
  const base = { id: row.id, kind: row.kind, status: row.status, updatedAt: row.updatedAt.getTime(), payload: row.payload };
  if (row.kind !== 'routine_change') return base as WeeklyProposalView;
  const writeback = getRoutineProposalOfWeekly(row.userId, row.id);
  const { routineId, exerciseId } = row.payload as RoutineChangeProposal;
  const routine = storedRoutine(row.userId, routineId);
  return { ...base, before: routine && exerciseState(routine, exerciseId), writeback: writeback && routineProposalView(writeback) } as WeeklyProposalView;
};

// su run sigue en cola o trabajando
const runLive = (row: WeeklyEvaluationRow): boolean => {
  const run = row.runId === null ? null : agentHost()?.runs.get(row.userId, row.runId);
  return run !== null && run !== undefined && RUN_ACTIVE_STATUSES.includes(run.status);
};

export const weeklyEvaluationView = (row: WeeklyEvaluationRow): WeeklyEvaluationView => ({
  id: row.id,
  weekStart: row.weekStart,
  trigger: row.trigger,
  status: row.status,
  createdAt: row.createdAt.getTime(),
  evaluation: row.status === 'done' ? row.evaluation : null,
  ai: row.status === 'done' ? { model: row.aiModel, provider: row.aiProvider } : null,
  reported: row.reportedAt !== null,
  live: runLive(row),
  proposals: row.status === 'done' ? listWeeklyProposals(row.userId, row.id).map(proposalView) : [],
});

/** la semana iso que acabó antes de hoy en la zona del titular */
export const lastClosedWeek = (now: number, timezone: string): string => addDays(weekStartOf(localDate(now, timezone)), -DAYS_PER_WEEK);

/** la revisión de una semana cerrada: la que ya hay (sin cupo) o una nueva con su run */
export function requestWeeklyEvaluation(userId: number, weekStart: string, trigger: WeeklyTrigger, now: number): WeeklyEvaluationView | { error: AgentError } {
  const ready = agentReady(userId);
  if ('error' in ready) return ready;
  // la ruta ya lo exige; la petición del lunes, aquí
  if (!hasActiveConsent(userId, HEALTH_DATA_CONSENT)) return { error: AGENT_ERRORS.closed };
  if (addDays(weekStart, WEEK_LAST_DAY) >= localDate(now, timezoneOf(userId))) return { error: AGENT_ERRORS.weekOpen };
  const existing = getWeeklyEvaluationByWeek(userId, weekStart);
  // una fallida solo la reabre el botón: el lunes no reintenta en cada tick
  if (existing && (existing.status !== 'failed' || trigger === 'scheduled')) return weeklyEvaluationView(existing);
  if (countAuditSince(userId, 'ai.weekly', new Date(now - WEEKLY.quotaWindowMs)) >= WEEKLY.dailyQuota) return { error: AGENT_ERRORS.quota };
  // en el mismo tramo síncrono que la comprobación: dos peticiones a la vez no pasan las dos el cupo
  recordAudit(userId, 'ai.weekly');
  const evaluation = existing ? reopenWeeklyEvaluation(userId, existing.id, trigger) : createWeeklyEvaluation(userId, weekStart, trigger);
  if (!evaluation) return { error: AGENT_ERRORS.closed };
  try {
    const run = ready.host.runs.create({
      userId,
      kind: 'weekly',
      expiresAt: new Date(now + AGENT_KIND.weekly.ttlMs),
      // hevy_derived lo marca la primera tool que le da un dato de hevy, en el run y en la evaluación (mcp/tools.ts)
      ext: { subjectKind: 'week', subjectId: evaluation.id },
    });
    setWeeklyEvaluationRun(userId, evaluation.id, run.id);
    return weeklyEvaluationView({ ...evaluation, runId: run.id });
  } catch (err) {
    moveWeeklyEvaluation(userId, evaluation.id, ['evaluating'], 'failed');
    throw err;
  }
}

/** lo que enseña la pestaña de revisiones para una semana */
export function weeklyStatus(userId: number, weekStart: string): WeeklyStatusResponse {
  const ready = agentReady(userId);
  const row = getWeeklyEvaluationByWeek(userId, weekStart);
  return {
    standing: hasAgentOptIn(userId, 'weekly'),
    scheduled: config.hevyAiApproval !== 'on_demand',
    blocked: 'error' in ready ? ready.error : null,
    evaluation: row && weeklyEvaluationView(row),
  };
}

/** el tick de los lunes: desde las 06:00 de cada zona, la semana anterior de quien lo pidió (nunca bajo on_demand).
 *  devuelve cuántas peticiones nuevas pasaron (una semana ya pedida no cuenta); un titular sin runner o sin cupo se
 *  salta y lo intenta el siguiente tick */
export function scheduleWeeklyEvaluations(now: number): number {
  if (config.hevyAiApproval === 'on_demand') return 0;
  return listAgentOptIns('weekly').filter(({ userId, timezone }) => {
    const timeZone = timezone ?? DEFAULT_TIMEZONE;
    const today = localDate(now, timeZone);
    const hour = Number(new Intl.DateTimeFormat(HOUR_LOCALE, { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now));
    const week = lastClosedWeek(now, timeZone);
    if (weekStartOf(today) !== today || hour < WEEKLY.mondayHour || getWeeklyEvaluationByWeek(userId, week)) return false;
    return !('error' in requestWeeklyEvaluation(userId, week, 'scheduled', now));
  }).length;
}

/** el run de una evaluación cerró sin ella (EventSink.run): falla si seguía evaluando con ese run */
export function failEvaluationOfRun(run: AgentRun): void {
  if (run.kind !== 'weekly' || run.subjectId === null || !CLOSED_RUN.has(run.status)) return;
  if (getWeeklyEvaluation(run.userId, run.subjectId)?.runId === run.id) moveWeeklyEvaluation(run.userId, run.subjectId, ['evaluating'], 'failed');
}

/** solo una hecha, una vez; queda en el audit */
export function reportWeeklyEvaluation(userId: number, id: number): boolean {
  if (!markWeeklyEvaluationReported(userId, id)) return false;
  recordAudit(userId, 'ai.report');
  return true;
}

export type ProposalDecision = { ok: true } | { error: 'not_found' | 'closed' | RoutineApplyError } | { issues: TargetIssue[] };

/** confirmar la versión vista: solo de una evaluación hecha de la última semana cerrada (ni una fallida ni una vieja);
 *  los objetivos pasan por setUserTargets (como a mano, frente a la semana en curso, y con el tope de paso); un cambio
 *  de rutina queda confirmado y se escribe en hevy (routines.ts), solo con la puerta de ia de hevy abierta */
export async function confirmWeeklyProposal(userId: number, seen: SeenProposal, now: number): Promise<ProposalDecision> {
  const proposal = getWeeklyProposal(userId, seen.id);
  if (!proposal) return { error: 'not_found' };
  if (proposal.status !== 'proposed' || proposal.updatedAt.getTime() !== seen.updatedAt) return { error: 'closed' };
  const timezone = timezoneOf(userId);
  const evaluation = getWeeklyEvaluation(userId, proposal.evaluationId);
  if (evaluation?.status !== 'done' || evaluation.weekStart !== lastClosedWeek(now, timezone)) return { error: 'closed' };
  if (proposal.kind === 'routine_change') return confirmAgentRoutineChange(userId, proposal, seen);
  const { kcal, proteinG, fatG } = proposal.payload as TargetsProposal;
  const result = setUserTargets(userId, timezone, { kcal, proteinG, fatG }, { source: 'ai', hevyDerived: proposal.hevyDerived, proposal: seen }, now);
  if ('issues' in result) return result;
  return 'closed' in result ? { error: 'closed' } : { ok: true };
}

export function dismissWeeklyProposal(userId: number, seen: SeenProposal): ProposalDecision {
  if (!getWeeklyProposal(userId, seen.id)) return { error: 'not_found' };
  return decideWeeklyProposal(userId, seen, 'dismissed') ? { ok: true } : { error: 'closed' };
}
