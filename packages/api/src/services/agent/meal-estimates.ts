// estimar una comida con el agente del titular: la estimación y su run de clase meal nacen juntos (sin runner
// confirmado, sin consentimiento de ia o pasado el cupo, ninguno). la propuesta llega por propose_meal y el titular
// la confirma (se registra como cualquier comida, con sus gramos) o la descarta (se cancela el run si sigue vivo). un
// run que cierra sin propuesta (cancelado, fallido, caducado en cola) deja la estimación caducada: se registra a mano
import { V0_FEATURE } from '@platform/runner-protocol';
import { RUN_ACTIVE_STATUSES, RUN_STATUS } from '@platform/runner-host';
import {
  AGENT_ERRORS,
  AI_PROCESSING_CONSENT,
  MEAL_ESTIMATE_OPEN,
  MEAL_INPUT_MAX_CHARS,
  type AgentError,
  type MealEstimateConfirm,
  type MealEstimateRequest,
  type MealEstimateStatus,
  type MealEstimateView,
} from '@jevi/contracts';
import { hasActiveConsent } from '../../queries/consents.js';
import {
  confirmMealEstimate,
  countMealEstimatesSince,
  createMealEstimate,
  deleteMealEstimate,
  getMealEstimate,
  listMealEstimates,
  moveMealEstimate,
  setMealEstimateRun,
} from '../../queries/meal-estimates.js';
import { resolveMeal, type MealLogContext, type MealLogError } from '../meals.js';
import type { MealEstimateRow } from '../../db/schema.js';
import { AGENT_KIND, MEAL_ESTIMATE_DAILY_QUOTA, MEAL_ESTIMATE_QUOTA_WINDOW_MS } from '../../constants.js';
import { agentAccess } from './access.js';
import { agentHost, type AgentHost, type AgentRun } from './host.js';
import { plainText } from './untrusted.js';

// las que la web enseña en el día: las confirmadas ya son comidas y las descartadas no cuentan
const VISIBLE: readonly MealEstimateStatus[] = ['estimating', 'proposed', 'expired'];
const DISCARDABLE: readonly MealEstimateStatus[] = [...MEAL_ESTIMATE_OPEN, 'expired'];
const CLOSED_RUN: ReadonlySet<string> = new Set([RUN_STATUS.failed, RUN_STATUS.canceled]);

export const mealEstimateView = (row: MealEstimateRow): MealEstimateView => ({
  id: row.id,
  localDate: row.localDate,
  slot: row.slot,
  input: row.input,
  text: row.inputText,
  status: row.status,
  createdAt: row.createdAt.getTime(),
  proposal: row.proposal,
  ai: row.proposal ? { model: row.aiModel, provider: row.aiProvider } : null,
});

/** el titular puede lanzar un agente ahora: host, consentimiento de ia y una máquina confirmada sin pausa */
export function agentReady(userId: number): { host: AgentHost } | { error: AgentError } {
  const host = agentHost();
  if (!host) return { error: AGENT_ERRORS.noRunner };
  if (!hasActiveConsent(userId, AI_PROCESSING_CONSENT)) return { error: AGENT_ERRORS.aiConsent };
  if (!host.machines.list(userId).some((m) => m.confirmedAt !== null && !m.paused)) return { error: AGENT_ERRORS.noRunner };
  return { host };
}

export function requestMealEstimate(userId: number, request: MealEstimateRequest, now: number): MealEstimateView | { error: AgentError } {
  const ready = agentReady(userId);
  if ('error' in ready) return ready;
  if (countMealEstimatesSince(userId, new Date(now - MEAL_ESTIMATE_QUOTA_WINDOW_MS)) >= MEAL_ESTIMATE_DAILY_QUOTA) return { error: AGENT_ERRORS.quota };
  const estimate = createMealEstimate(userId, {
    localDate: request.localDate,
    slot: request.slot,
    input: request.input,
    inputText: plainText(request.text, MEAL_INPUT_MAX_CHARS),
  });
  try {
    const run = ready.host.runs.create({
      userId,
      kind: 'meal',
      expiresAt: new Date(now + AGENT_KIND.meal.ttlMs),
      // con foto, solo una máquina que baja adjuntos
      ...(estimate.input === 'photo' ? { requires: [V0_FEATURE.attachments] } : {}),
      ext: { subjectKind: 'meal_estimate', subjectId: estimate.id, hevyDerived: agentAccess(userId).hevy },
    });
    setMealEstimateRun(userId, estimate.id, run.id);
    return mealEstimateView({ ...estimate, runId: run.id });
  } catch (err) {
    deleteMealEstimate(userId, estimate.id);
    throw err;
  }
}

export const listDayEstimates = (userId: number, localDate: string): MealEstimateView[] => listMealEstimates(userId, localDate, VISIBLE).map(mealEstimateView);

export type ConfirmError = 'not_found' | 'closed' | 'invalid' | MealLogError;

/** registra las líneas que el titular se queda, con sus gramos; devuelve la fecha de la comida */
export function confirmMealEstimateItems(userId: number, id: number, body: MealEstimateConfirm, context: MealLogContext): { localDate: string } | { error: ConfirmError } {
  const estimate = getMealEstimate(userId, id);
  if (!estimate) return { error: 'not_found' };
  const proposal = estimate.proposal;
  if (estimate.status !== 'proposed' || !proposal) return { error: 'closed' };
  const indexes = body.items.map((item) => item.index);
  if (new Set(indexes).size !== indexes.length || indexes.some((index) => !proposal.items[index])) return { error: 'invalid' };
  const resolved = resolveMeal(
    userId,
    {
      localDate: estimate.localDate,
      slot: estimate.slot,
      items: body.items.map(({ index, grams }) => ({ ref: proposal.items[index]!.ref, grams, basis: proposal.items[index]!.basis === 'portion' ? 'portion' : 'grams' })),
    },
    context,
  );
  if ('error' in resolved) return resolved;
  return confirmMealEstimate(userId, id, resolved.meal, resolved.items) === null ? { error: 'closed' } : { localDate: estimate.localDate };
}

/** false si no existe o ya estaba cerrada; cancela su run si sigue vivo */
export function discardMealEstimate(userId: number, id: number): boolean {
  const estimate = getMealEstimate(userId, id);
  if (!estimate || !moveMealEstimate(userId, id, DISCARDABLE, 'discarded')) return false;
  const host = agentHost();
  const run = estimate.runId === null ? null : host?.runs.get(userId, estimate.runId);
  if (run && RUN_ACTIVE_STATUSES.includes(run.status)) host!.runs.cancel(userId, run.id);
  return true;
}

/** el run de una estimación cerró sin propuesta (EventSink.run): caduca si seguía estimando */
export function expireEstimateOfRun(run: AgentRun): void {
  if (run.kind !== 'meal' || run.subjectId === null || !CLOSED_RUN.has(run.status)) return;
  moveMealEstimate(run.userId, run.subjectId, ['estimating'], 'expired');
}
