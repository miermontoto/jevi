// el registro de tools de los agentes: las de jevi y las del kit (ask_user y get_answer, sobre el host de verdad: con el
// falso de las pruebas no hay pregunta que guardar). allow() en cada list y cada call con la puerta del momento
// (allowAgentTool) y solo para un token per-run. errorText deja pasar al agente el mensaje de un ToolUserError y nada más
import { createToolRegistry, type ToolRegistry, type ToolRegistryOptions } from '@platform/mcp-server';
import { allowAgentTool } from '../services/agent/access.js';
import type { AgentPrincipal } from '../services/agent/host.js';
import { runnerHost } from '../services/agent/runner.js';
import { AGENT_MCP } from '../constants.js';
import { toolErrorText } from './errors.js';
import { agentTools } from './tools.js';

export const agentToolOptions: ToolRegistryOptions<AgentPrincipal> = {
  tools: [...agentTools, ...runnerHost.tools],
  allow: (principal, _scope, tool) => principal.scope === AGENT_MCP.scope && allowAgentTool(principal, tool),
  errorText: toolErrorText,
};

export const agentToolRegistry: ToolRegistry<AgentPrincipal> = createToolRegistry(agentToolOptions);
