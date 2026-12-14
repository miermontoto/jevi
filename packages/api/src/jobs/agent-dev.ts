// solo en desarrollo (AGENT_FAKE_HOST=1): el host de runners falso en memoria con la política, los prompts y los
// ganchos de jevi en lugar del de verdad, y una vinculación simulada para recorrer el asistente sin un duckhunt-runner.
// nada persiste: un reinicio olvida máquinas y runs (las estimaciones abiertas quedan estimando hasta que se descartan)
import { every } from '@platform/observability';
import { createFakeHost, type FakeAnnounce } from '@platform/runner-host/testing';
import { V0_BACKEND, V0_FEATURE } from '@platform/runner-protocol';
import { SUBSCRIPTION_AUTH_METHOD, type AgentRunKind, type SimulatedBackend } from '@jevi/contracts';
import { config } from '../config.js';
import { agentHost, installAgentHost, type AgentExt } from '../services/agent/host.js';
import { agentHostOptions } from '../services/agent/policy.js';
import { AGENT_DISCOVERY_FEATURES, AGENT_MCP, APP_HOMEPAGE, RUNNER_VERSION } from '../constants.js';

const DEV_SWEEP_MS = 60_000;
const DEV_VERSION = { current: RUNNER_VERSION, outdated: '0.42.0' } as const;
const API_KEY_INFO = { auth_method: 'api_key', api_provider: 'firstParty' } as const;

// lo que anunciaría el runner de cada caso del asistente: con suscripción, con api key o anterior a toolset.fs_read
const ANNOUNCE: Readonly<Record<SimulatedBackend, FakeAnnounce>> = {
  subscription: { version: DEV_VERSION.current, features: [...AGENT_DISCOVERY_FEATURES], backend: { id: V0_BACKEND.claudeCode, info: { auth_method: SUBSCRIPTION_AUTH_METHOD } } },
  api_key: { version: DEV_VERSION.current, features: [...AGENT_DISCOVERY_FEATURES], backend: { id: V0_BACKEND.claudeCode, info: API_KEY_INFO } },
  outdated: { version: DEV_VERSION.outdated, features: AGENT_DISCOVERY_FEATURES.filter((f) => f !== V0_FEATURE.toolsetFsRead && f !== V0_FEATURE.backendInfo) },
};

export function startDevAgentHost(): () => void {
  const host = createFakeHost<AgentRunKind, AgentExt>({
    ...agentHostOptions,
    mcp: { serverName: AGENT_MCP.serverName, url: `${config.publicOrigin ?? APP_HOMEPAGE}${AGENT_MCP.path}`, scope: AGENT_MCP.scope },
    defaults: { run: () => ({ subjectKind: null, subjectId: null, hevyDerived: false }), runner: () => ({}) },
  });
  const previous = agentHost();
  installAgentHost(host, {
    // el primer claim deja en la fila la versión, las features y la cuenta del backend (pending: no reclama nada)
    async pair(userId, backend) {
      const daemon = host.pair(userId, { label: `dev-${backend}` });
      await daemon.claim(ANNOUNCE[backend]);
      return daemon.machine;
    },
  });
  const stop = every('sweep agent runs', DEV_SWEEP_MS, () => host.sweep(), { runAtStart: false });
  return () => {
    stop();
    installAgentHost(previous);
  };
}
