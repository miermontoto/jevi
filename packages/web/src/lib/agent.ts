// utilidades de la ui de agentes: textos de error, nombres de proveedor, la etiqueta «generado por ia», el sondeo
// mientras el ordenador del titular trabaja y los pasos de su feed en vivo
import type { AgentError, AiLabel, MealGramBasis, MealProposalWarning } from '@jevi/contracts';
import { m } from '$lib/paraglide/messages';

// mientras algo espera al ordenador del titular (una estimación, el ping, una máquina nueva)
export const AGENT_POLL_MS = 5_000;
// el feed en vivo de un run, mientras vive
export const FEED_POLL_MS = 2_000;
// el tope de un sondeo que no ve cambios (un run en cola: su ordenador puede estar apagado horas)
export const POLL_MAX_MS = 30_000;

/** la espera siguiente de un sondeo sin cambios: el doble, hasta POLL_MAX_MS */
export const backoff = (ms: number): number => Math.min(ms * 2, POLL_MAX_MS);

/** sondea solo con la pestaña a la vista (al volver, enseguida): `task` devuelve la espera hasta la vuelta siguiente,
 *  o null para parar. devuelve la limpieza del $effect */
export function poll(task: () => Promise<number | null>, firstMs = 0): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let stopped = false;
  const tick = async () => {
    timer = undefined;
    if (stopped || document.hidden) return;
    busy = true;
    const next = await task();
    busy = false;
    if (next === null) stopped = true;
    else if (!stopped) timer = setTimeout(tick, next);
  };
  const resume = () => void (!document.hidden && !timer && !busy && tick());
  document.addEventListener('visibilitychange', resume);
  timer = setTimeout(tick, firstMs);
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', resume);
  };
}

export const AGENT_ERROR_TEXT: Record<AgentError, () => string> = {
  ai_consent: m.agent_error_ai_consent,
  no_runner: m.agent_error_no_runner,
  quota: m.agent_error_quota,
  machine_limit: m.agent_error_machine_limit,
  closed: m.agent_error_closed,
  photo_type: m.agent_error_photo_type,
  photo_too_large: m.agent_error_photo_too_large,
  photo_invalid: m.agent_error_photo_invalid,
  week_open: m.agent_error_week_open,
  hevy_gate: m.agent_error_hevy_gate,
};

// las tools de jevi que el feed enseña (por nombre, nunca sus argumentos); una que no está, con el texto genérico
const FEED_TOOL_TEXT: Readonly<Record<string, () => string>> = {
  get_context: m.agent_feed_tool_context,
  get_metrics_bundle: m.agent_feed_tool_week,
  get_prior_evaluations: m.agent_feed_tool_prior,
  get_day_log: m.agent_feed_tool_day,
  get_routine: m.agent_feed_tool_routine,
  get_exercise_history: m.agent_feed_tool_exercise,
  submit_evaluation: m.agent_feed_tool_submit,
  propose_targets: m.agent_feed_tool_targets,
  propose_routine_change: m.agent_feed_tool_routine_change,
  get_workout_bundle: m.agent_feed_tool_workout,
  get_prior_workout_evaluations: m.agent_feed_tool_prior,
  submit_workout_evaluation: m.agent_feed_tool_submit,
  ask_user: m.agent_feed_tool_ask,
  get_answer: m.agent_feed_tool_answer,
};
export const feedToolText = (tool: string): string => (FEED_TOOL_TEXT[tool] ?? m.agent_feed_tool_other)();

// api_provider de backend_info (claude auth status) → nombre comercial; uno desconocido sale tal cual
const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  firstParty: 'Anthropic',
  bedrock: 'Amazon Bedrock',
  vertex: 'Google Vertex AI',
  foundry: 'Microsoft Foundry',
};
export const providerName = (provider: string | null): string => (provider ? (PROVIDER_NAMES[provider] ?? provider) : m.ai_provider_unknown());

export const aiLabel = (ai: AiLabel): string => m.ai_label({ model: ai.model ?? m.ai_model_unknown(), provider: providerName(ai.provider) });

export const BASIS_LABELS: Record<MealGramBasis, () => string> = {
  stated: m.estimate_basis_stated,
  portion: m.estimate_basis_portion,
  visual: m.estimate_basis_visual,
  typical: m.estimate_basis_typical,
};

export const WARNING_LABELS: Record<MealProposalWarning['code'], () => string> = {
  atwater: m.estimate_warning_atwater,
  portion_high: m.estimate_warning_portion_high,
  portion_low: m.estimate_warning_portion_low,
  wide_range: m.estimate_warning_wide_range,
  meal_energy_high: m.estimate_warning_meal_energy_high,
};
