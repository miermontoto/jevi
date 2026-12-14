// qué puede tocar el agente de un titular, con la foto de consentimientos y conexión del momento: choose la usa para
// no reclamar un run sin consentimiento, el claim para las platformTools y los adjuntos del segmento, la bajada de un
// adjunto la repite, y allow() la recalcula en cada list y cada call (un consentimiento retirado, caducado por versión
// o hevy desconectado cortan a mitad de run). la puerta de ia de hevy es un requisito legal (términos de hevy): bajo
// none, las tools y los campos de hevy solo llegan a las cuentas del responsable; bajo on_demand, solo a lo que el
// titular pidió (runAccess la cierra a una revisión del lunes que ya estaba en cola)
import { AI_PROCESSING_CONSENT, HEALTH_DATA_CONSENT } from '@jevi/contracts';
import { config } from '../../config.js';
import { hasActiveConsent } from '../../queries/consents.js';
import { getHevyConnection } from '../../queries/hevy.js';
import { getMealEstimate } from '../../queries/meal-estimates.js';
import { getUser } from '../../queries/users.js';
import { getWeeklyEvaluation } from '../../queries/weekly.js';
import { AGENT_KIND, AGENT_TOOL_SCOPE, AGENT_TOOL_SCOPES, type AgentToolName, type AgentToolScope } from '../../constants.js';
import type { AgentRun } from './host.js';

export interface AgentAccess {
  // consentimiento de ia vigente: sin él, ninguna tool
  ai: boolean;
  // consentimiento de salud vigente: nutrition y photo
  health: boolean;
  // la puerta de hevy abierta para el titular, con hevy conectado y activo
  hevy: boolean;
}

/** la puerta de ia de hevy para el titular: con aprobación de hevy, todos; sin ella (none), solo el responsable */
export function hevyAiAllowed(userId: number): boolean {
  if (config.hevyAiApproval !== 'none') return true;
  const user = getUser(userId);
  return user !== null && config.hevyAiOwnerSubs.has(user.oidcSub);
}

export function agentAccess(userId: number): AgentAccess {
  const ai = hasActiveConsent(userId, AI_PROCESSING_CONSENT);
  const health = hasActiveConsent(userId, HEALTH_DATA_CONSENT);
  const hevy = ai && health && getHevyConnection(userId)?.status === 'active' && hevyAiAllowed(userId);
  return { ai, health, hevy };
}

// una revisión del lunes (en cola de antes de pasar a on_demand): on_demand solo aprueba lo que pide el botón
const scheduledUnderOnDemand = (run: AgentRun): boolean =>
  config.hevyAiApproval === 'on_demand' && run.subjectKind === 'week' && run.subjectId !== null && getWeeklyEvaluation(run.userId, run.subjectId)?.trigger === 'scheduled';

/** la foto de accesos de un run: la de su titular, sin hevy para una revisión del lunes bajo on_demand */
export function runAccess(run: AgentRun): AgentAccess {
  const access = agentAccess(run.userId);
  return access.hevy && scheduledUnderOnDemand(run) ? { ...access, hevy: false } : access;
}

// la comida del run trae foto (el scope photo solo existe para ella)
const hasPhoto = (run: AgentRun): boolean =>
  run.subjectKind === 'meal_estimate' && run.subjectId !== null && getMealEstimate(run.userId, run.subjectId)?.input === 'photo';

const scopeAllowed = (scope: AgentToolScope | null, access: AgentAccess, run: AgentRun): boolean => {
  if (scope === AGENT_TOOL_SCOPE.hevy) return access.hevy;
  if (scope === AGENT_TOOL_SCOPE.photo) return photosAllowed(access) && hasPhoto(run);
  if (scope === AGENT_TOOL_SCOPE.nutrition) return access.health;
  return true;
};

/** el run puede trabajar con esa foto de accesos: ia siempre, y salud si su clase la lee */
export const runAllowed = (run: Pick<AgentRun, 'kind'>, access: AgentAccess): boolean => access.ai && (!AGENT_KIND[run.kind].health || access.health);

/** la foto viaja (adjunto o get_meal_photo) solo con los dos consentimientos */
export const photosAllowed = (access: AgentAccess): boolean => access.ai && access.health;

/** las tools del run con esa foto de accesos: las de su clase que la puerta deja */
export const agentToolsFor = (run: AgentRun, access: AgentAccess): AgentToolName[] =>
  runAllowed(run, access) ? AGENT_KIND[run.kind].tools.filter((tool) => scopeAllowed(AGENT_TOOL_SCOPES[tool], access, run)) : [];

/** allow() del endpoint mcp: solo el agente de un run vivo en su segmento (principal() ya rechaza uno pasado de su tope),
 *  y solo las tools que su clase y la puerta le dejan ahora */
export function allowAgentTool(principal: { userId: number; run: AgentRun | null }, tool: string): boolean {
  const run = principal.run;
  if (!run || run.userId !== principal.userId) return false;
  return agentToolsFor(run, runAccess(run)).includes(tool as AgentToolName);
}
