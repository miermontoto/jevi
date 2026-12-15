// el registro de tools de los agentes: las de jevi y las del kit (ask_user y get_answer), estas del host instalado
// (AgentHost.tools: el de verdad, o el falso de desarrollo y de las pruebas, que también guarda preguntas). el registro
// fija su forma, la misma en los dos, y cada llamada va al handler del host de ese momento. allow() en cada list y cada
// call con la puerta del momento (allowAgentTool) y solo para un token per-run. errorText deja pasar al agente el
// mensaje de un ToolUserError y nada más
import { createToolRegistry, type McpTool, type ToolRegistry, type ToolRegistryOptions } from '@platform/mcp-server';
import { allowAgentTool } from '../services/agent/access.js';
import { agentHost, type AgentPrincipal } from '../services/agent/host.js';
import { runnerHost } from '../services/agent/runner.js';
import { AGENT_MCP } from '../constants.js';
import { toolErrorText } from './errors.js';
import { agentTools } from './tools.js';

const installedTool = (tool: McpTool<AgentPrincipal>): McpTool<AgentPrincipal> => ({
  ...tool,
  handler: (call) => {
    const own = agentHost()?.tools.find((t) => t.name === tool.name);
    if (!own) throw new Error(`${tool.name} sin host de runners instalado`);
    return own.handler(call);
  },
});

export const agentToolOptions: ToolRegistryOptions<AgentPrincipal> = {
  tools: [...agentTools, ...runnerHost.tools.map(installedTool)],
  allow: (principal, _scope, tool) => principal.scope === AGENT_MCP.scope && allowAgentTool(principal, tool),
  errorText: toolErrorText,
};

export const agentToolRegistry: ToolRegistry<AgentPrincipal> = createToolRegistry(agentToolOptions);
