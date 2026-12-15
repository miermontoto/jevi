// agentes (j5): clases de run, máquinas vinculadas, estimaciones de comida con su propuesta, y las formas que viajan
// por /api/agent y /api/meal-estimates. los agentes corren en el runner de cada titular; jevi nunca llama a un proveedor
import type { FoodRef, FoodSource, MealSlot, MealStatus, Nutrients } from './nutrition.js';

// clases de run (rh_run.kind): ping tras confirmar la máquina, meal por cada estimación, weekly por cada revisión semanal,
// workout por cada evaluación de un entreno
export const AGENT_RUN_KINDS = ['ping', 'meal', 'weekly', 'workout'] as const;
export type AgentRunKind = (typeof AGENT_RUN_KINDS)[number];

// a qué apunta rh_run.subject_id: una estimación de comida, una revisión semanal (weekly_evaluation) o la evaluación de un
// entreno (workout_evaluation)
export const AGENT_SUBJECT_KINDS = ['meal_estimate', 'week', 'workout'] as const;
export type AgentSubjectKind = (typeof AGENT_SUBJECT_KINDS)[number];

// cómo llega una comida al agente: texto, dictado del teclado o foto (la foto, con @platform/media)
export const MEAL_INPUT_KINDS = ['text', 'voice', 'photo'] as const;
export type MealInputKind = (typeof MEAL_INPUT_KINDS)[number];
export const MEAL_TEXT_INPUT_KINDS = ['text', 'voice'] as const satisfies readonly MealInputKind[];
export const MEAL_INPUT_MAX_CHARS = 500;

// de dónde sacó el agente los gramos de una línea: dichos, una ración, a ojo en la foto o lo típico
export const MEAL_GRAM_BASES = ['stated', 'portion', 'visual', 'typical'] as const;
export type MealGramBasis = (typeof MEAL_GRAM_BASES)[number];

// ciclo de una estimación: el agente propone, el titular confirma (crea la comida) o descarta; sin propuesta a tiempo
// o con el run cancelado, caduca y se registra a mano
export const MEAL_ESTIMATE_STATUSES = ['estimating', 'proposed', 'confirmed', 'discarded', 'expired'] as const satisfies readonly MealStatus[];
export type MealEstimateStatus = (typeof MEAL_ESTIMATE_STATUSES)[number];
// las que aún admiten una propuesta del agente
export const MEAL_ESTIMATE_OPEN: readonly MealEstimateStatus[] = ['estimating', 'proposed'];

// avisos de una propuesta: van al agente (puede corregir y volver a proponer) y a la tarjeta
export const MEAL_PROPOSAL_WARNINGS = ['atwater', 'portion_high', 'portion_low', 'wide_range', 'meal_energy_high'] as const;
export type MealProposalWarningCode = (typeof MEAL_PROPOSAL_WARNINGS)[number];
// la pregunta aclaratoria (como mucho una) viaja en la tarjeta
export const MEAL_QUESTION_MAX_CHARS = 200;

export interface MealGrams {
  est: number;
  low: number;
  high: number;
}

export interface MealProposalItem {
  ref: FoodRef;
  source: FoodSource;
  name: string;
  brand: string | null;
  grams: MealGrams;
  basis: MealGramBasis;
  // no se ve ni se dijo (aceite, aliño)
  implicit: boolean;
  // calculados en código para grams.est
  nutrients: Nutrients;
}

export interface MealProposalWarning {
  // índice de la línea; null = de la comida entera
  item: number | null;
  code: MealProposalWarningCode;
}

export interface MealProposal {
  items: MealProposalItem[];
  totals: Nutrients;
  question: string | null;
  warnings: MealProposalWarning[];
}

// la etiqueta «generado por ia · <modelo> en tu runner (<proveedor>)»
export interface AiLabel {
  model: string | null;
  provider: string | null;
}

export interface MealEstimateView {
  id: number;
  localDate: string;
  slot: MealSlot;
  input: MealInputKind;
  text: string | null;
  status: MealEstimateStatus;
  createdAt: number;
  proposal: MealProposal | null;
  ai: AiLabel | null;
}

export interface MealEstimatesResponse {
  estimates: MealEstimateView[];
}

export interface MealEstimateRequest {
  localDate: string;
  slot: MealSlot;
  input: (typeof MEAL_TEXT_INPUT_KINDS)[number];
  text: string;
}

// la foto de una comida (multipart: estos campos y `photo`): la web la re-codifica a jpeg de MEAL_PHOTO_CLIENT_PX de
// lado; la api solo admite jpeg, png y webp (heic, heif y avif: «conviértela o haz otra»), ya sin metadatos
export interface MealPhotoEstimateFields {
  localDate: string;
  slot: MealSlot;
  // una nota opcional del titular («sin aceite», «media ración»)
  text?: string;
}
export const MEAL_PHOTO_FIELD = 'photo';
export const MEAL_PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const MEAL_PHOTO_CLIENT_PX = 1568;

// lo que el titular se queda de la propuesta: líneas por índice con sus gramos (las que no estén, fuera)
export interface MealEstimateConfirm {
  items: { index: number; grams: number }[];
}

// una máquina vinculada tal como la ve la web
export interface AgentMachineView {
  id: number;
  name: string | null;
  label: string | null;
  version: string | null;
  // features de su último claim; null = aún no ha reclamado
  features: string[] | null;
  // las de minFeatures que no anunció: hay que actualizar el runner
  missingFeatures: string[];
  confirmed: boolean;
  paused: boolean;
  online: boolean;
  lastSeenAt: number;
  createdAt: number;
  // la cuenta del backend (backend_info), solo por transparencia
  backend: { authMethod: string | null; apiProvider: string | null } | null;
  // credenciales de api (no la suscripción): factura esa cuenta, con sus condiciones comerciales
  apiKey: boolean;
}

// aviso de cada vinculación nueva, con un clic para revocarla, hasta que el titular lo descarta
export interface PairingNoticeView {
  id: number;
  machineId: number;
  label: string | null;
  createdAt: number;
}

export const PING_STATUSES = ['waiting', 'done', 'failed'] as const;
export type PingStatus = (typeof PING_STATUSES)[number];

export interface AgentPingView {
  status: PingStatus;
  reply: string | null;
  createdAt: number;
}

export interface AgentStatusResponse {
  // hay un host de runners en este servidor
  available: boolean;
  // el host falso de desarrollo: la web ofrece simular una vinculación
  simulated: boolean;
  aiConsent: boolean;
  setupCommand: string;
  maxMachines: number;
  machines: AgentMachineView[];
  notices: PairingNoticeView[];
  ping: AgentPingView | null;
}

// cuentas de backend que simula la vinculación de desarrollo
export const SIMULATED_BACKENDS = ['subscription', 'api_key', 'outdated'] as const;
export type SimulatedBackend = (typeof SIMULATED_BACKENDS)[number];

// códigos { error } de /api/agent y /api/meal-estimates que la web distingue
export const AGENT_ERRORS = {
  aiConsent: 'ai_consent',
  noRunner: 'no_runner',
  quota: 'quota',
  machineLimit: 'machine_limit',
  closed: 'closed',
  // la foto: un tipo que no se admite (heic…), demasiado grande, o una imagen que no se puede leer entera
  photoType: 'photo_type',
  photoTooLarge: 'photo_too_large',
  photoInvalid: 'photo_invalid',
  // la revisión de una semana que aún no ha acabado
  weekOpen: 'week_open',
  // la puerta de ia de hevy cerrada para el titular (o hevy sin conectar): lo que solo lee datos de hevy no se pide
  hevyGate: 'hevy_gate',
} as const;
export type AgentError = (typeof AGENT_ERRORS)[keyof typeof AGENT_ERRORS];

// en línea = último claim hace menos de esto (el daemon reclama cada pocos segundos)
export const MACHINE_ONLINE_MS = 30_000;
// auth_method de un login con suscripción (claude auth status); cualquier otro son credenciales de api o de la nube
export const SUBSCRIPTION_AUTH_METHOD = 'claude.ai';
export const isApiKeyBackend = (authMethod: string | null | undefined): boolean => !!authMethod && authMethod !== SUBSCRIPTION_AUTH_METHOD;
// api_provider de la api de anthropic: el de la suscripción aunque no lo informe
export const FIRST_PARTY_PROVIDER = 'firstParty';
export const backendProvider = (info: { auth_method?: string; api_provider?: string } | null | undefined): string | null =>
  info?.api_provider ?? (info?.auth_method === SUBSCRIPTION_AUTH_METHOD ? FIRST_PARTY_PROVIDER : null);

// las pantallas de la spa del vínculo de un runner: el consent (?request_token=<id>) y la out-of-band (?code, ?error,
// ?connected=1). oauth-as redirige a ellas; leen y deciden por su api (/oauth/authorize/requests y /decision). el id
// del consent y el code son secretos: sus nombres son de los que la telemetría del navegador tapa (core-api, redact.ts)
export const RUNNER_PAGES = { consent: '/runner/authorize', code: '/runner/code' } as const;
export const RUNNER_PAGE_PARAM = { request: 'request_token', code: 'code', error: 'error', connected: 'connected' } as const;
export const RUNNER_CONNECTED_FLAG = '1';

// ---------- preguntas y feed de un run ----------
// las clases de pregunta del kit (questions-lite): sí o no, una opción o un texto corto; la respuesta reanuda el run
export const AGENT_QUESTION_KINDS = ['yes_no', 'choice', 'text'] as const;
export type AgentQuestionKind = (typeof AGENT_QUESTION_KINDS)[number];
export const YES_NO_ANSWERS = ['yes', 'no'] as const;
export type YesNoAnswer = (typeof YES_NO_ANSWERS)[number];
export const AGENT_ANSWER_MAX_CHARS = 200;

// la pregunta pendiente de un run que espera al titular: texto del agente, limpio (texto plano sin caracteres de control)
export interface AgentQuestionView {
  id: number;
  kind: AgentQuestionKind;
  text: string;
  options: { id: string; label: string }[];
  expiresAt: number;
  // quién la escribió: el modelo del run y el proveedor de su máquina
  ai: AiLabel;
}

// yes_no y choice: el id de la opción (yes, no o uno de options); text: el texto
export interface AgentAnswerRequest {
  answer: string;
}

// un run que sigue trabajando (en cola, en marcha o sin latido): la web sondea su feed; waiting espera al titular
export const RUN_FEED_QUEUED = 'queued';
export const RUN_FEED_LIVE_STATUSES = [RUN_FEED_QUEUED, 'running', 'lost'] as const;

// lo que el titular ve de un run mientras trabaja: su estado y las tools de jevi que llamó, solo por nombre (nunca sus
// argumentos ni resultados, ni la prosa del agente)
export interface AgentRunFeed {
  status: string;
  live: boolean;
  tools: { seq: number; tool: string }[];
}
