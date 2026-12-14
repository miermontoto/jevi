// cortar el acceso de los agentes de un titular: retirar el consentimiento de ia o el de salud, desconectar
// hevy, desvincular una máquina o borrar la cuenta cancelan sus runs vivos, y cancelar un run revoca su token per-run
// (el principal del mcp deja de resolver al momento). al arrancar se cancelan los que ya no tienen el consentimiento
// que su clase pide (uno caducado por versión no pasó por ningún retiro). sin host instalado no hay runs que cancelar
import { RUN_ACTIVE_STATUSES } from '@platform/runner-host';
import { listUsersWithActiveRuns } from '../../queries/agent.js';
import { agentAccess, runAllowed } from './access.js';
import { agentHost } from './host.js';

/** cancela los runs vivos del titular; devuelve cuántos */
export function cancelAgentRuns(userId: number): number {
  const host = agentHost();
  if (!host) return 0;
  return host.runs.list(userId, { status: RUN_ACTIVE_STATUSES }).filter((run) => host.runs.cancel(userId, run.id) !== null).length;
}

/** al arrancar: cancela los runs vivos cuyo titular ya no tiene el consentimiento que pide su clase; devuelve cuántos */
export function cancelUnconsentedRuns(): number {
  const host = agentHost();
  if (!host) return 0;
  return listUsersWithActiveRuns()
    .map((userId) => {
      const access = agentAccess(userId);
      return host.runs.list(userId, { status: RUN_ACTIVE_STATUSES }).filter((run) => !runAllowed(run, access) && host.runs.cancel(userId, run.id) !== null).length;
    })
    .reduce((sum, n) => sum + n, 0);
}

/** borrado de la cuenta (j7a): desvincula cada máquina (revoca su credencial) y cancela lo que quede en cola */
export function revokeAgentAccess(userId: number): void {
  const host = agentHost();
  if (!host) return;
  host.machines.list(userId).forEach((machine) => host.machines.unpair(userId, machine.id));
  cancelAgentRuns(userId);
}
