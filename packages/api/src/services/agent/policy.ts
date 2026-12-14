// la política de jevi para el host de runners (createFakeHost hoy, createRunnerHost de P4b al cablear): qué máquina
// trabaja, qué run reclama, con qué toolset y qué hacer con cada informe. todo run es de perfil read y sin shell, web,
// memoria, escritura ni lectura de ficheros (salvo su carpeta de adjuntos): solo las tools de jevi que la puerta deja.
// nada de lo que una decisión necesita viaja en RunSpec.host: tras un reinicio el host lo pierde (onResult recibe
// host undefined), así que todo se deriva de las tablas de jevi
import { AGENT_PROMPT_PROFILE, AGENT_RUN_ISOLATION, TOOLSET_SHELL, TOOLSET_V1, type ToolsetV1 } from '@platform/runner-protocol';
import { MACHINE_STATE, RESULT_ACTION, type AttachmentStore, type EventSink, type HostPolicy, type ResultDecision, type RunHooks } from '@platform/runner-host';
import type { AgentRunKind } from '@jevi/contracts';
import { createRunnerNotice, deleteRunnerNotices, getLatestAgentReply } from '../../queries/agent.js';
import { recordAudit } from '../../queries/audit.js';
import { getMealEstimate, markMealEstimateRequeued, setMealEstimateModel } from '../../queries/meal-estimates.js';
import { AGENT_KIND, AGENT_KIND_PRIORITY, AGENT_MAX_MACHINES, AGENT_MIN_FEATURES, AGENT_RUN_ERRORS } from '../../constants.js';
import { agentAccess, agentToolsFor } from './access.js';
import { agentHost, mealPhotoStore, type AgentExt, type AgentRun } from './host.js';
import { expireEstimateOfRun } from './meal-estimates.js';
import { AGENT_REQUEUE_INPUT, agentPrompts } from './prompts.js';
import { cancelAgentRuns } from './revoke.js';

const accept: ResultDecision = { action: RESULT_ACTION.accept };
const requeue: ResultDecision = { action: RESULT_ACTION.requeue, input: AGENT_REQUEUE_INPUT };
const fail = (error: string): ResultDecision => ({ action: RESULT_ACTION.fail, error });

// la foto de la comida del run (sin almacén instalado, ninguna)
const photosOf = (run: AgentRun) =>
  run.kind === 'meal' && run.subjectKind === 'meal_estimate' && run.subjectId !== null ? (mealPhotoStore()?.attachments(run.userId, run.subjectId) ?? []) : [];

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
  // meal > ping > weekly; dentro de una clase, el más antiguo (la cola llega ordenada)
  choose: (queue) => {
    const best = Math.min(...queue.map((run) => AGENT_KIND_PRIORITY.indexOf(run.kind)));
    return queue.findIndex((run) => AGENT_KIND_PRIORITY.indexOf(run.kind) === best);
  },
  // platformTools con la foto de consentimientos y conexión de este claim; allow() la repite en cada llamada
  segment: (run) => {
    const kind = AGENT_KIND[run.kind];
    const photos = photosOf(run);
    return {
      profile: AGENT_PROMPT_PROFILE.read,
      isolation: AGENT_RUN_ISOLATION.worktree,
      model: kind.model,
      effort: kind.effort,
      timeoutMs: kind.timeoutMs,
      toolset: agentToolset(agentToolsFor(run, agentAccess(run.userId))),
      ...(photos.length ? { attachments: photos } : {}),
    };
  },
};

// meal: la propuesta; ping: la respuesta. sin su artefacto, se re-encola una vez y luego falla a la vista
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
  getLatestAgentReply(run.userId, run.id) !== null ? accept : (run.segment ?? 1) <= 1 ? requeue : fail(AGENT_RUN_ERRORS.noReply);

export const agentHooks: RunHooks<AgentRunKind, AgentExt> = {
  // `host` nunca se usa: tras un reinicio llega undefined y la decisión sale igual de las tablas
  onResult: (run, report) => (run.kind === 'meal' ? mealResult(run, report.model) : run.kind === 'ping' ? pingResult(run) : accept),
};

export const agentEvents: EventSink<AgentRunKind, AgentExt> = {
  run: expireEstimateOfRun,
  feed: () => {},
  question: () => {},
  // vinculada (aviso con revocación, una vez por máquina) o desvinculada desde cualquier lado (cancela los runs vivos
  // del titular: los que no tomó esa máquina también)
  machine: (m) => {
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

// la bajada de un adjunto (el kit ya comprobó dueño, máquina y segmento)
export const agentAttachments: AttachmentStore<AgentRunKind, AgentExt> = {
  open: (run, n) => {
    const file = run.subjectId === null ? null : mealPhotoStore()?.open(run.userId, run.subjectId, n);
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
