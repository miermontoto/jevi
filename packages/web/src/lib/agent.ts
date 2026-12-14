// utilidades de la ui de agentes: textos de error, nombres de proveedor, la etiqueta «generado por ia» y el sondeo
// mientras el ordenador del titular trabaja
import type { AgentError, AiLabel, MealGramBasis, MealProposalWarning } from '@jevi/contracts';
import { m } from '$lib/paraglide/messages';

// mientras algo espera al ordenador del titular (una estimación, el ping, una máquina nueva)
export const AGENT_POLL_MS = 5_000;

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
};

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
