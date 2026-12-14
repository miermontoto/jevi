// los puertos de la capa de agentes: el host de runners (lo que jevi usa de él: runs y máquinas), la vinculación
// simulada del host falso de desarrollo y el almacén de fotos de comida. createFakeHost y el createRunnerHost de P4b
// cumplen AgentHost tal cual; sin host instalado, las funciones de ia están apagadas y el resto de jevi sigue igual
import type { V0Attachment } from '@platform/runner-protocol';
import type { Machine, MachinesApi, Run, RunnerHostExtOf, RunnerHostTables, RunPrincipal, RunsApi } from '@platform/runner-host';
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
}

/** solo el host falso de desarrollo: un daemon simulado que se vincula y reclama una vez con esa cuenta de backend */
export interface DevPairing {
  pair(userId: number, backend: SimulatedBackend): Promise<AgentMachine>;
}

/** la foto de una estimación: los adjuntos que viajan en el claim y sus bytes (ya sin metadatos, de @platform/media) */
export interface MealPhotoStore {
  attachments(userId: number, estimateId: number): V0Attachment[];
  open(userId: number, estimateId: number, n: number): { bytes: Uint8Array; mimeType: string } | null;
}

let installed: { host: AgentHost; dev: DevPairing | null } | null = null;
let photos: MealPhotoStore | null = null;

export function installAgentHost(host: AgentHost | null, dev: DevPairing | null = null): void {
  installed = host && { host, dev };
}
export const agentHost = (): AgentHost | null => installed?.host ?? null;
export const devPairing = (): DevPairing | null => installed?.dev ?? null;

export function installMealPhotoStore(store: MealPhotoStore | null): void {
  photos = store;
}
export const mealPhotoStore = (): MealPhotoStore | null => photos;
