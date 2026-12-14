// el asistente de vinculación: estado de las máquinas del titular (pending hasta «es mi ordenador», versión, features
// que faltan, cuenta del backend), los avisos de cada vinculación con su revocación, el ping tras confirmar y, solo
// con el host falso de desarrollo, una vinculación simulada. desvincular cancela sus runs (agentEvents.machine)
import { RUN_STATUS, RUNNER_HOST_ERROR, type RunStatus } from '@platform/runner-host';
import {
  AGENT_ERRORS,
  AI_PROCESSING_CONSENT,
  backendProvider,
  isApiKeyBackend,
  MACHINE_ONLINE_MS,
  type AgentError,
  type AgentMachineView,
  type AgentPingView,
  type AgentStatusResponse,
  type PingStatus,
  type SimulatedBackend,
} from '@jevi/contracts';
import { config } from '../../config.js';
import { dismissRunnerNotice, getLatestAgentReply, listRunnerNotices } from '../../queries/agent.js';
import { recordAudit } from '../../queries/audit.js';
import { hasActiveConsent } from '../../queries/consents.js';
import { WindowLimiter } from '../../rate-limit.js';
import { AGENT_KIND, AGENT_MAX_MACHINES, AGENT_MIN_FEATURES, APP_HOMEPAGE, PING_LIMIT, RUNNER_SETUP } from '../../constants.js';
import { agentHost, devPairing, type AgentMachine } from './host.js';
import { agentReady } from './meal-estimates.js';

const PING_STATUS: Readonly<Record<RunStatus, PingStatus>> = {
  [RUN_STATUS.queued]: 'waiting',
  [RUN_STATUS.running]: 'waiting',
  [RUN_STATUS.waiting]: 'waiting',
  [RUN_STATUS.lost]: 'waiting',
  [RUN_STATUS.done]: 'done',
  [RUN_STATUS.failed]: 'failed',
  [RUN_STATUS.canceled]: 'failed',
};
const PING_LIST_LIMIT = 1;

const pingLimiter = new WindowLimiter(PING_LIMIT.max, PING_LIMIT.windowMs);

export const setupCommand = (): string => `npx ${RUNNER_SETUP.package} setup ${config.publicOrigin ?? APP_HOMEPAGE} --as ${RUNNER_SETUP.as}`;

export const machineView = (m: AgentMachine, now: number): AgentMachineView => ({
  id: m.id,
  name: m.name,
  label: m.label,
  version: m.version,
  features: m.features,
  missingFeatures: m.features ? AGENT_MIN_FEATURES.filter((feature) => !m.features!.includes(feature)) : [],
  confirmed: m.confirmedAt !== null,
  paused: m.paused,
  online: now - m.lastSeenAt.getTime() < MACHINE_ONLINE_MS,
  lastSeenAt: m.lastSeenAt.getTime(),
  createdAt: m.createdAt.getTime(),
  backend: m.backendInfo ? { authMethod: m.backendInfo.auth_method ?? null, apiProvider: backendProvider(m.backendInfo) } : null,
  apiKey: isApiKeyBackend(m.backendInfo?.auth_method),
});

function lastPing(userId: number): AgentPingView | null {
  const run = agentHost()?.runs.list(userId, { kind: ['ping'], limit: PING_LIST_LIMIT })[0];
  return run ? { status: PING_STATUS[run.status], reply: getLatestAgentReply(userId, run.id), createdAt: run.createdAt.getTime() } : null;
}

export function agentStatus(userId: number, now: number): AgentStatusResponse {
  const host = agentHost();
  const machines = host?.machines.list(userId) ?? [];
  const paired = new Set(machines.map((m) => m.id));
  return {
    available: host !== null,
    simulated: devPairing() !== null,
    aiConsent: hasActiveConsent(userId, AI_PROCESSING_CONSENT),
    setupCommand: setupCommand(),
    maxMachines: AGENT_MAX_MACHINES,
    machines: machines.map((m) => machineView(m, now)),
    notices: listRunnerNotices(userId)
      .filter((notice) => paired.has(notice.runnerId))
      .map((notice) => ({ id: notice.id, machineId: notice.runnerId, label: notice.label, createdAt: notice.createdAt.getTime() })),
    ping: lastPing(userId),
  };
}

/** «es mi ordenador»: sale de pending; false si no es suya */
export function confirmMachine(userId: number, machineId: number): boolean {
  const confirmed = agentHost()?.machines.confirm(userId, machineId) ?? null;
  if (confirmed) recordAudit(userId, 'runner.confirm');
  return confirmed !== null;
}

/** revoca su credencial y cancela los runs vivos del titular; false si no es suya */
export const unpairMachine = (userId: number, machineId: number): boolean => (agentHost()?.machines.unpair(userId, machineId) ?? null) !== null;

export const dismissPairingNotice = (userId: number, id: number): boolean => dismissRunnerNotice(userId, id);

/** el ping del asistente (get_context y reply en la máquina): prueba el camino entero tras confirmar */
export function requestPing(userId: number, now: number): { error: AgentError } | null {
  const ready = agentReady(userId);
  if ('error' in ready) return ready;
  if (!pingLimiter.take(String(userId))) return { error: AGENT_ERRORS.quota };
  ready.host.runs.create({ userId, kind: 'ping', expiresAt: new Date(now + AGENT_KIND.ping.ttlMs), ext: { subjectKind: null, subjectId: null, hevyDerived: false } });
  return null;
}

/** solo el host falso de desarrollo; null = no hay vinculación simulada en este servidor */
export async function simulatePairing(userId: number, backend: SimulatedBackend): Promise<AgentMachineView | { error: AgentError } | null> {
  const dev = devPairing();
  if (!dev) return null;
  try {
    return machineView(await dev.pair(userId, backend), Date.now());
  } catch (err) {
    if ((err as { code?: string }).code === RUNNER_HOST_ERROR.machineLimit) return { error: AGENT_ERRORS.machineLimit };
    throw err;
  }
}
