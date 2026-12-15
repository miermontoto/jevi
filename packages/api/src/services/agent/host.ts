// los puertos de la capa de agentes: el host de runners (lo que jevi usa de él: runs, máquinas, preguntas y las tools del
// kit) y la vinculación simulada del host falso de desarrollo. createRunnerHost (runner.ts) y createFakeHost cumplen AgentHost tal cual; sin
// host instalado, las funciones de ia están apagadas y el resto de jevi sigue igual
import type { McpTool } from '@platform/mcp-server';
import type { Machine, MachinesApi, QuestionsApi, Run, RunnerHostExtOf, RunnerHostTables, RunPrincipal, RunsApi } from '@platform/runner-host';
import type { AgentRunKind, SimulatedBackend } from '@jevi/contracts';
import type { RH_EXTEND } from '../../db/rh-extend.js';

/** las columnas de jevi en rh_run y rh_runner (la X de HostPolicy) */
export type AgentExt = RunnerHostExtOf<RunnerHostTables<typeof RH_EXTEND>>;
export type AgentRun = Run<AgentRunKind, AgentExt>;
export type AgentMachine = Machine<AgentExt>;
/** quien llama al mcp: el agente de un run con su token per-run (run null = otro cliente, siempre rechazado) */
export type AgentPrincipal = RunPrincipal<AgentRunKind, AgentExt, unknown>;

export interface AgentHost {
  runs: RunsApi<AgentRunKind, AgentExt>;
  machines: MachinesApi<AgentExt>;
  questions: QuestionsApi;
  // ask_user y get_answer sobre las preguntas de este host
  tools: readonly McpTool<AgentPrincipal>[];
}

/** solo el host falso de desarrollo: un daemon simulado que se vincula y reclama una vez con esa cuenta de backend */
export interface DevPairing {
  pair(userId: number, backend: SimulatedBackend): Promise<AgentMachine>;
}

let installed: { host: AgentHost; dev: DevPairing | null } | null = null;

export function installAgentHost(host: AgentHost | null, dev: DevPairing | null = null): void {
  installed = host && { host, dev };
}
export const agentHost = (): AgentHost | null => installed?.host ?? null;
export const devPairing = (): DevPairing | null => installed?.dev ?? null;
