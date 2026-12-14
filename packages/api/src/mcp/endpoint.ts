// /mcp de jevi sobre createMcpEndpoint: el registro de los agentes (allow con la puerta del momento, errorText sin
// internos) y solo el principal de un token per-run de un run vivo en su segmento (cualquier otro bearer, el del daemon
// incluido, es 401). sus topes van tras autenticar: el cuerpo y las llamadas por titular, que cuentan mensajes
import { createMcpEndpoint } from '@platform/mcp-server';
import { WELL_KNOWN_PATH } from '@platform/oauth-as';
import { publicBase, runnerHost } from '../services/agent/runner.js';
import type { AgentPrincipal } from '../services/agent/host.js';
import type { AppEnv } from '../app-env.js';
import { AGENT_MCP, AGENT_MCP_LIMITS, APP_NAME, VERSION } from '../constants.js';
import { agentToolOptions } from './registry.js';

export const agentMcp = createMcpEndpoint<AgentPrincipal, AppEnv>({
  ...agentToolOptions,
  name: APP_NAME,
  version: VERSION,
  authenticate: (c) => runnerHost.principal(c),
  resourceMetadataUrl: (c) => `${publicBase(c)}${WELL_KNOWN_PATH.protectedResource}${AGENT_MCP.path}`,
  bodyLimitBytes: AGENT_MCP_LIMITS.bodyBytes,
  rateLimit: { ...AGENT_MCP_LIMITS.rate, key: (principal) => String(principal.userId) },
});
