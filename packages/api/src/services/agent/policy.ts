// la política de jevi para el host de runners (createRunnerHost en runner.ts; createFakeHost en desarrollo): qué máquina
// trabaja, qué run reclama, con qué toolset y adjuntos y qué hacer con cada informe (el tope del segmento es del kit). todo
// run es de perfil read y sin shell, web, memoria, escritura ni lectura de ficheros (salvo su carpeta de adjuntos):
// solo las tools de jevi que la puerta deja. los consentimientos se miran en el claim (choose y segment) y en la
// bajada de cada adjunto, no solo al crear el run: uno caducado por versión no canceló nada. nada de lo que una
// decisión necesita viaja en RunSpec.host: tras un reinicio el host lo pierde (onResult recibe host undefined), así
// que todo se deriva de las tablas de jevi. una evaluación que acaba su turno con una pregunta pendiente se acepta: el
// kit deja el run en waiting y la respuesta lo reanuda en el segmento siguiente. una que el titular nunca verá se cierra
// antes de decidir
import { AGENT_PROMPT_PROFILE, AGENT_RUN_ISOLATION, TOOLSET_SHELL, TOOLSET_V1, type ToolsetV1 } from '@platform/runner-protocol';
import { MACHINE_STATE, RESULT_ACTION, segmentOverdue, type AttachmentStore, type EventSink, type HostPolicy, type ResultDecision, type RunHooks } from '@platform/runner-host';
import type { AgentRunKind, WeeklyStatus } from '@jevi/contracts';
import { createRunnerNotice, deleteRunnerNotices, getAgentReply, recordRunnerClient } from '../../queries/agent.js';
import { recordAudit } from '../../queries/audit.js';
import { getMealEstimate, markMealEstimateRequeued, setMealEstimateModel } from '../../queries/meal-estimates.js';
import { getWeeklyEvaluation, markWeeklyEvaluationRequeued, moveWeeklyEvaluation, setWeeklyEvaluationModel } from '../../queries/weekly.js';
import { getWorkoutEvaluation, markWorkoutEvaluationRequeued, moveWorkoutEvaluation, setWorkoutEvaluationModel } from '../../queries/workout.js';
import { AGENT_KIND, AGENT_KIND_PRIORITY, AGENT_MAX_MACHINES, AGENT_MIN_FEATURES, AGENT_RUN_ERRORS, WEEKLY, WORKOUT } from '../../constants.js';
import { agentAccess, agentToolsFor, photosAllowed, runAccess, runAllowed } from './access.js';
import { agentHost, type AgentExt, type AgentRun } from './host.js';
import { expireEstimateOfRun } from './meal-estimates.js';
import { mealPhotos } from './photos.js';
import { AGENT_REQUEUE_INPUT, agentPrompts } from './prompts.js';
import { cancelAgentRuns } from './revoke.js';
import { awaitsAnswer, closeHiddenQuestions } from './runs.js';
import { failEvaluationOfRun } from './weekly.js';
import { failWorkoutEvaluationOfRun } from './workout.js';

const accept: ResultDecision = { action: RESULT_ACTION.accept };
const requeue: ResultDecision = { action: RESULT_ACTION.requeue, input: AGENT_REQUEUE_INPUT };
const fail = (error: string): ResultDecision => ({ action: RESULT_ACTION.fail, error });

// la estimación con foto del run
const photoSubject = (run: AgentRun): number | null => (run.kind === 'meal' && run.subjectKind === 'meal_estimate' ? run.subjectId : null);

export const agentToolset = (platformTools: string[]): ToolsetV1 => ({
  v: TOOLSET_V1,
  shell: TOOLSET_SHELL.none,
  fsWrite: false,
  memory: false,
  web: false,
  vcsPush: false,
  fsRead: false,
  grants: [],
  platformTools,
});

export const agentPolicy: HostPolicy<AgentRunKind, AgentExt> = {
  // pending hasta «es mi ordenador» (en el cable, paused)
  machine: (m) => (m.confirmedAt ? MACHINE_STATE.ok : MACHINE_STATE.pending),
  // meal > ping > workout > weekly; dentro de una clase, el más antiguo (la cola llega ordenada). un run cuyo titular ya
  // no tiene el consentimiento o la puerta que su clase pide no se reclama (null: el claim sale sin trabajo y el
  // arranque o su caducidad lo cierran)
  choose: (queue) => {
    const rank = (run: AgentRun) => (runAllowed(run, runAccess(run)) ? AGENT_KIND_PRIORITY.indexOf(run.kind) : Infinity);
    const best = Math.min(...queue.map(rank));
    return best === Infinity ? null : queue.findIndex((run) => rank(run) === best);
  },
  // platformTools y adjuntos con la foto de consentimientos y conexión de este claim; allow() y la bajada la repiten
  segment: (run) => {
    const kind = AGENT_KIND[run.kind];
    const access = runAccess(run);
    const subject = photoSubject(run);
    const photos = subject !== null && photosAllowed(access) ? mealPhotos().attachments(run.userId, subject) : [];
    return {
      profile: AGENT_PROMPT_PROFILE.read,
      isolation: AGENT_RUN_ISOLATION.worktree,
      model: kind.model,
      effort: kind.effort,
      timeoutMs: kind.timeoutMs,
      toolset: agentToolset(agentToolsFor(run, access)),
      ...(photos.length ? { attachments: photos } : {}),
    };
  },
};

// meal: la propuesta; ping: la respuesta; weekly y workout: la evaluación. sin su artefacto, se re-encola una vez y luego
// falla a la vista
function mealResult(run: AgentRun, model: string | undefined): ResultDecision {
  const estimate = run.subjectId === null ? null : getMealEstimate(run.userId, run.subjectId);
  if (!estimate) return fail(AGENT_RUN_ERRORS.subjectGone);
  if (model) setMealEstimateModel(run.userId, estimate.id, model);
  if (estimate.proposal) return accept;
  if (estimate.requeued || estimate.status !== 'estimating') return fail(AGENT_RUN_ERRORS.noProposal);
  markMealEstimateRequeued(run.userId, estimate.id);
  return requeue;
}

// un ping nunca recibe input del titular: su segundo segmento solo puede ser el re-encolado
const pingResult = (run: AgentRun): ResultDecision =>
  getAgentReply(run.userId, run.id) !== null ? accept : (run.segment ?? 1) <= 1 ? requeue : fail(AGENT_RUN_ERRORS.noReply);

// las queries de una tabla de evaluaciones (weekly_evaluation, workout_evaluation) que decide su resultado
interface EvaluationStore {
  get(userId: number, id: number): { id: number; runId: number | null; status: WeeklyStatus; requeued: boolean; attempts: number } | null;
  setModel(userId: number, id: number, model: string): void;
  markRequeued(userId: number, id: number): void;
  move(userId: number, id: number, from: readonly WeeklyStatus[], to: WeeklyStatus): boolean;
  maxAttempts: number;
}

// una evaluación que gastó sus intentos de envío no se re-encola; la de otro run (reabierta) no es suya; con una
// pregunta pendiente que el titular verá, el kit la deja esperando (una que no se enseña cuenta como si no preguntó)
const evaluationResult =
  (store: EvaluationStore) =>
  (run: AgentRun, model: string | undefined): ResultDecision => {
    const evaluation = run.subjectId === null ? null : store.get(run.userId, run.subjectId);
    if (!evaluation || evaluation.runId !== run.id) return fail(AGENT_RUN_ERRORS.subjectGone);
    if (model) store.setModel(run.userId, evaluation.id, model);
    if (evaluation.status === 'done' || (evaluation.status === 'evaluating' && awaitsAnswer(run, Date.now()))) return accept;
    if (evaluation.requeued || evaluation.status !== 'evaluating' || evaluation.attempts >= store.maxAttempts) {
      store.move(run.userId, evaluation.id, ['evaluating'], 'failed');
      return fail(AGENT_RUN_ERRORS.noEvaluation);
    }
    store.markRequeued(run.userId, evaluation.id);
    return requeue;
  };

const RESULTS: Readonly<Record<AgentRunKind, (run: AgentRun, model: string | undefined) => ResultDecision>> = {
  meal: mealResult,
  ping: pingResult,
  weekly: evaluationResult({
    get: getWeeklyEvaluation,
    setModel: setWeeklyEvaluationModel,
    markRequeued: markWeeklyEvaluationRequeued,
    move: moveWeeklyEvaluation,
    maxAttempts: WEEKLY.maxAttempts,
  }),
  workout: evaluationResult({
    get: getWorkoutEvaluation,
    setModel: setWorkoutEvaluationModel,
    markRequeued: markWorkoutEvaluationRequeued,
    move: moveWorkoutEvaluation,
    maxAttempts: WORKOUT.maxAttempts,
  }),
};

// el cierre de un run sin su artefacto, por clase
const CLOSED: Readonly<Record<AgentRunKind, (run: AgentRun) => void>> = {
  meal: expireEstimateOfRun,
  ping: () => {},
  weekly: failEvaluationOfRun,
  workout: failWorkoutEvaluationOfRun,
};

export const agentHooks: RunHooks<AgentRunKind, AgentExt> = {
  // `host` nunca se usa: tras un reinicio llega undefined y la decisión sale igual de las tablas. una pregunta que no se
  // enseña (con un enlace) se cierra antes: si no, el kit dejaría el run esperando por ella hasta que caducara
  onResult: (run, report) => {
    closeHiddenQuestions(run, Date.now());
    return RESULTS[run.kind](run, report.model);
  },
};

export const agentEvents: EventSink<AgentRunKind, AgentExt> = {
  // cerrado sin su artefacto (también pasado su tope: failed con RH_CLOSE_REASON.timeout, sin onResult; o cancelado con
  // su pregunta caducada): la estimación caduca, la evaluación falla
  run: (run) => CLOSED[run.kind](run),
  feed: () => {},
  question: () => {},
  // vinculada (aviso con revocación, una vez por máquina) o desvinculada desde cualquier lado (cancela los runs vivos
  // del titular: los que no tomó esa máquina también); su cliente dcr queda ligado al titular para el borrado de la cuenta
  machine: (m) => {
    recordRunnerClient(m.userId, m.clientId);
    const paired = agentHost()?.machines.list(m.userId).some((other) => other.id === m.id) ?? false;
    if (paired) {
      if (createRunnerNotice(m.userId, m.id, m.name ?? m.label)) recordAudit(m.userId, 'runner.pair');
      return;
    }
    deleteRunnerNotices(m.userId, m.id);
    cancelAgentRuns(m.userId);
    recordAudit(m.userId, 'runner.unpair');
  },
};

// la bajada de un adjunto (el kit ya comprobó dueño, máquina y segmento): los dos consentimientos, otra vez ahora, y
// dentro del tope del segmento
export const agentAttachments: AttachmentStore<AgentRunKind, AgentExt> = {
  open: async (run, n) => {
    const subject = photoSubject(run);
    if (subject === null || segmentOverdue(run, Date.now()) || !photosAllowed(agentAccess(run.userId))) return null;
    const file = await mealPhotos().open(run.userId, subject, n);
    return file ? { body: file.bytes, size: file.bytes.byteLength, mimeType: file.mimeType } : null;
  },
};

/** lo que createFakeHost y createRunnerHost reciben igual de jevi */
export const agentHostOptions = {
  policy: agentPolicy,
  prompts: agentPrompts,
  hooks: agentHooks,
  events: agentEvents,
  attachments: agentAttachments,
  minFeatures: AGENT_MIN_FEATURES,
  maxMachinesPerUser: AGENT_MAX_MACHINES,
};
