// la evaluación de un entreno con el agente del titular (plan §9, j6b): una evaluación por entreno y su run de clase
// workout nacen juntos (sin runner confirmado, sin los consentimientos, con la puerta de ia de hevy cerrada o pasado el
// cupo de una cada 24 h, ninguno). todo su bundle sale de hevy: bajo HEVY_AI_APPROVAL none solo la tiene el responsable.
// la petición fija la lanza la sync al traer un entreno nuevo (empezado tras pedirla y hace menos de WORKOUT.freshMs),
// nunca bajo on_demand (solo el botón). pedirla otra vez devuelve la misma sin gastar cupo; una fallida se reabre con el
// botón. el agente la escribe con submit_workout_evaluation, con el lint de la semanal
import { createLogger } from '@platform/observability';
import { RUN_STATUS } from '@platform/runner-host';
import { AGENT_ERRORS, HEALTH_DATA_CONSENT, type AgentError, type WeeklyTrigger, type WorkoutEvaluationsResponse, type WorkoutEvaluationView } from '@jevi/contracts';
import { config } from '../../config.js';
import { countAuditSince, recordAudit } from '../../queries/audit.js';
import { consentInForce } from '../../queries/consents.js';
import { hasSyncedHevyWorkout, latestSyncedWorkout, listRecentHevyWorkoutIds } from '../../queries/hevy.js';
import { agentOptInSince, hasAgentOptIn } from '../../queries/weekly.js';
import {
  createWorkoutEvaluation,
  getWorkoutEvaluation,
  getWorkoutEvaluationByWorkout,
  listWorkoutEvaluations,
  markWorkoutEvaluationReported,
  moveWorkoutEvaluation,
  reopenWorkoutEvaluation,
  setWorkoutEvaluationRun,
} from '../../queries/workout.js';
import type { WorkoutEvaluationRow } from '../../db/schema.js';
import { AGENT_KIND, HEVY_RECENT_WORKOUTS, WORKOUT } from '../../constants.js';
import { agentAccess } from './access.js';
import type { AgentHost, AgentRun } from './host.js';
import { agentReady } from './meal-estimates.js';
import { pendingQuestion, runWorking } from './runs.js';

const CLOSED_RUN: ReadonlySet<string> = new Set([RUN_STATUS.failed, RUN_STATUS.canceled]);
const log = createLogger('workout');

export const workoutEvaluationView = (row: WorkoutEvaluationRow): WorkoutEvaluationView => ({
  id: row.id,
  workoutId: row.workoutId,
  trigger: row.trigger,
  status: row.status,
  createdAt: row.createdAt.getTime(),
  evaluation: row.status === 'done' ? row.evaluation : null,
  ai: row.status === 'done' ? { model: row.aiModel, provider: row.aiProvider } : null,
  reported: row.reportedAt !== null,
  live: runWorking(row.userId, row.runId),
  runId: row.runId,
  question: pendingQuestion(row.userId, row.runId),
});

// se puede pedir ahora: el runner y la ia, la salud (la ruta ya la exige; la petición fija, aquí) y la puerta de hevy
function workoutReady(userId: number): { host: AgentHost } | { error: AgentError } {
  const ready = agentReady(userId);
  if ('error' in ready) return ready;
  if (!consentInForce(userId, HEALTH_DATA_CONSENT)) return { error: AGENT_ERRORS.closed };
  return agentAccess(userId).hevy ? ready : { error: AGENT_ERRORS.hevyGate };
}

/** la evaluación de un entreno: la que ya hay (sin cupo) o una nueva con su run; null si el entreno no existe, se
 *  borró en hevy o no tiene payload */
export function requestWorkoutEvaluation(userId: number, workoutId: string, trigger: WeeklyTrigger, now: number): WorkoutEvaluationView | { error: AgentError } | null {
  if (!hasSyncedHevyWorkout(userId, workoutId)) return null;
  const ready = workoutReady(userId);
  if ('error' in ready) return ready;
  const existing = getWorkoutEvaluationByWorkout(userId, workoutId);
  // una fallida solo la reabre el botón
  if (existing && (existing.status !== 'failed' || trigger === 'scheduled')) return workoutEvaluationView(existing);
  if (countAuditSince(userId, 'ai.workout', new Date(now - WORKOUT.quotaWindowMs)) >= WORKOUT.dailyQuota) return { error: AGENT_ERRORS.quota };
  // todo síncrono desde la comprobación hasta el audit: dos peticiones a la vez no pasan las dos el cupo, y una que no
  // llega a crear su run no lo gasta
  const evaluation = existing ? reopenWorkoutEvaluation(userId, existing.id, trigger) : createWorkoutEvaluation(userId, workoutId, trigger);
  if (!evaluation) return { error: AGENT_ERRORS.closed };
  try {
    // su sujeto es un entreno de hevy: nace marcado, y la purga de la desconexión lo borra
    const run = ready.host.runs.create({ userId, kind: 'workout', expiresAt: new Date(now + AGENT_KIND.workout.ttlMs), ext: { subjectKind: 'workout', subjectId: evaluation.id, hevyDerived: true } });
    setWorkoutEvaluationRun(userId, evaluation.id, run.id);
    recordAudit(userId, 'ai.workout');
    return workoutEvaluationView({ ...evaluation, runId: run.id });
  } catch (err) {
    moveWorkoutEvaluation(userId, evaluation.id, ['evaluating'], 'failed');
    throw err;
  }
}

/** lo que enseña la web: la petición fija y las evaluaciones de los entrenos recientes, o la de `workoutId` */
export function workoutStatus(userId: number, workoutId?: string): WorkoutEvaluationsResponse {
  const workouts = workoutId === undefined ? listRecentHevyWorkoutIds(userId, HEVY_RECENT_WORKOUTS) : [workoutId];
  const ready = workoutReady(userId);
  return {
    standing: hasAgentOptIn(userId, 'workout'),
    scheduled: config.hevyAiApproval !== 'on_demand',
    blocked: 'error' in ready ? ready.error : null,
    evaluations: listWorkoutEvaluations(userId, workouts).map(workoutEvaluationView),
  };
}

/** tras una pasada de sync que empezó en `since`: el entreno más reciente que trajo, para quien pidió la petición fija y
 *  solo si empezó tras pedirla y hace menos de WORKOUT.freshMs (nunca bajo on_demand); true si salió una evaluación
 *  nueva. sin runner, sin la puerta o pasado el cupo, nada (el botón sigue ahí); un fallo no tumba la sync */
export function scheduleWorkoutEvaluation(userId: number, since: Date, now: number): boolean {
  try {
    const optedIn = config.hevyAiApproval === 'on_demand' ? null : agentOptInSince(userId, 'workout');
    const workoutId = optedIn && latestSyncedWorkout(userId, since, new Date(Math.max(optedIn.getTime(), now - WORKOUT.freshMs)));
    if (!workoutId || getWorkoutEvaluationByWorkout(userId, workoutId)) return false;
    const requested = requestWorkoutEvaluation(userId, workoutId, 'scheduled', now);
    return requested !== null && !('error' in requested);
  } catch (err) {
    log.warn(`evaluación fija de un entreno sin pedir (titular ${userId}): ${err instanceof Error ? err.name : 'error'}`);
    return false;
  }
}

/** el run de una evaluación cerró sin ella (EventSink.run): falla si seguía evaluando con ese run */
export function failWorkoutEvaluationOfRun(run: AgentRun): void {
  if (run.kind !== 'workout' || run.subjectId === null || !CLOSED_RUN.has(run.status)) return;
  if (getWorkoutEvaluation(run.userId, run.subjectId)?.runId === run.id) moveWorkoutEvaluation(run.userId, run.subjectId, ['evaluating'], 'failed');
}

/** solo una hecha, una vez; queda en el audit */
export function reportWorkoutEvaluation(userId: number, id: number): boolean {
  if (!markWorkoutEvaluationReported(userId, id)) return false;
  recordAudit(userId, 'ai.report');
  return true;
}
