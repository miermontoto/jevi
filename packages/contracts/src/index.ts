// vocabulario compartido entre la api y la web: enums de dominio y las formas que viajan por /api
export * from './agent.js';
export * from './dates.js';
export * from './meal-library.js';
export * from './metrics.js';
export * from './nutrition.js';
export * from './routines.js';
export * from './weekly.js';
export * from './workout.js';

export const LOCALES = ['en', 'es'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';
// zona de cálculo hasta que el cliente siembra la suya (users.timezone null)
export const DEFAULT_TIMEZONE = 'UTC';

export const UNITS = ['metric', 'imperial'] as const;
export type Units = (typeof UNITS)[number];

// sexo para la fórmula de bmr (mifflin–st jeor), no identidad
export const BMR_SEXES = ['male', 'female'] as const;
export type BmrSex = (typeof BMR_SEXES)[number];

// consentimientos versionados del ledger (rgpd art. 9: salud y ia van aparte)
export const CONSENT_KINDS = ['terms', 'health_data', 'ai_processing'] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];
// las condiciones de uso con la edad mínima: hasta aceptarlas (y otra vez si cambia la versión) no se escribe nada ni
// se lee nada de salud, ni se conceden los otros dos
export const TERMS_CONSENT = 'terms' satisfies ConsentKind;
// rgpd art. 9: sin él no se conecta hevy, no se sincroniza y no se registra comida ni peso; retirarlo purga lo
// derivado de hevy y todo lo registrado de comida y peso
export const HEALTH_DATA_CONSENT = 'health_data' satisfies ConsentKind;
// aparte del de salud: sin él no corre ningún agente; retirarlo cancela los runs del titular, revoca sus tokens y
// borra lo que generó la ia sin confirmar
export const AI_PROCESSING_CONSENT = 'ai_processing' satisfies ConsentKind;
const FIRST_CONSENT_VERSION = '2026-12-15';
// versión vigente del texto de cada clase. solo cuenta un consentimiento de la versión de su clase: subir una pide
// consentir otra vez esa clase, no las demás (comparten FIRST_CONSENT_VERSION hasta que una cambie sola)
export const CONSENT_VERSIONS: Readonly<Record<ConsentKind, string>> = {
  terms: FIRST_CONSENT_VERSION,
  health_data: FIRST_CONSENT_VERSION,
  ai_processing: FIRST_CONSENT_VERSION,
};
export const SHA256_HEX_LENGTH = 64;
// las clases con un texto que se consiente (el servidor lo sirve y calcula su sha256)
export const CONSENT_TEXT_KINDS = [TERMS_CONSENT, HEALTH_DATA_CONSENT, AI_PROCESSING_CONSENT] as const;
export type ConsentTextKind = (typeof CONSENT_TEXT_KINDS)[number];

// GET /api/consents/text: lo que se muestra para consentir, en un idioma, con el sha256 que calcula el servidor
export interface ConsentTextResponse {
  kind: ConsentTextKind;
  version: string;
  locale: Locale;
  paragraphs: string[];
  textSha256: string;
}
// se consiente el texto servido: su sha256 vuelve como prueba de cuál se vio, y uno que ya no es el vigente es 409
export interface ConsentRequest {
  kind: ConsentTextKind;
  version: string;
  locale: Locale;
  textSha256: string;
  // los términos lo exigen: la casilla de MIN_AGE_YEARS o más
  ageConfirmed?: true;
}
export interface ConsentWithdrawRequest {
  kind: ConsentKind;
}
export const MIN_AGE_YEARS = 16;

// cuenta (j7a): la exportación en json (GET /api/account/export, por páginas) y el borrado, que pide escribir la frase
// de messages (account_delete_phrase, en cualquier idioma)
export const ACCOUNT_EXPORT_FORMAT = 'export/1';
// terms: el 403 { error } de una escritura, una ruta de salud o un consentimiento sin los términos vigentes aceptados.
// reauth_required: el 403 de borrar la cuenta sin un login de mier id reciente en esta sesión (la web arranca el step-up)
export const ACCOUNT_ERRORS = { confirmation: 'confirmation_mismatch', consentTextChanged: 'consent_text_changed', terms: 'terms', reauthRequired: 'reauth_required' } as const;
export interface AccountDeleteRequest {
  phrase: string;
}
// GET /api/account/delete: si borrar ahora pediría antes el step-up
export interface AccountDeleteStatus {
  reauthRequired: boolean;
}
// step-up de borrar la cuenta: navegar a REAUTH_START_PATH (con sesión) pide a mier id un login nuevo, y el callback
// vuelve siempre a REAUTH_RETURN_PATH con ?reauth=done|failed (una ruta fija: nada que traiga el navegador la elige)
export const REAUTH_START_PATH = '/api/auth/oidc/reauth';
export const REAUTH_RETURN_PATH = '/settings';
export const REAUTH_PARAM = 'reauth';
export const REAUTH_RESULTS = ['done', 'failed'] as const;
export type ReauthResult = (typeof REAUTH_RESULTS)[number];

// alcance de un borrado que se re-aplica tras restaurar un backup (ai: lo que generaron los agentes, al retirar su
// consentimiento)
export const DELETION_SCOPES = ['account', 'hevy', 'health', 'ai'] as const;
export type DeletionScope = (typeof DELETION_SCOPES)[number];

// origen de un peso; precedencia manual > dispositivo > hevy (menor gana): un día con varios muestra el de más rango
export const WEIGHT_SOURCES = ['manual', 'hevy', 'healthkit', 'health_connect'] as const;
export type WeightSource = (typeof WEIGHT_SOURCES)[number];
export const WEIGHT_PRECEDENCE: Readonly<Record<WeightSource, number>> = { manual: 0, healthkit: 1, health_connect: 1, hevy: 2 };
export const MANUAL_WEIGHT_SOURCE = 'manual' satisfies WeightSource;
export const WEIGHT_LIMITS = { minKg: 20, maxKg: 400, minFatPct: 2, maxFatPct: 75 } as const;

// el peso que cuenta de cada día, con su origen (un peso de hevy hace hevy_derived lo que se calcule con él)
export interface WeightEntryView {
  date: string;
  kg: number;
  fatPct: number | null;
  source: WeightSource;
}

export interface WeightsResponse {
  entries: WeightEntryView[];
}

export interface WeightRequest {
  kg: number;
  fatPct?: number | null;
}

// broken: hevy rechazó el refresh token (acceso retirado o rotación perdida) y hace falta reconectar
export const HEVY_CONNECTION_STATUSES = ['active', 'broken'] as const;
export type HevyConnectionStatus = (typeof HEVY_CONNECTION_STATUSES)[number];

// motivos con los que el callback oauth de hevy vuelve a ajustes (?error=); ?connected marca el éxito
export const HEVY_CONNECT_ERRORS = ['unconfigured', 'readonly', 'consent', 'denied', 'state', 'session', 'exchange', 'linked_elsewhere', 'rate_limited'] as const;
export type HevyConnectError = (typeof HEVY_CONNECT_ERRORS)[number];
// sin el consentimiento de salud vigente: el mismo motivo al conectar hevy y en el 403 { error } de comida y peso
export const CONSENT_ERROR = 'consent' satisfies HevyConnectError;
export const HEVY_ERROR_PARAM = 'error';
export const HEVY_CONNECTED_PARAM = 'connected';
export const HEVY_RELINK_PARAM = 'relink';

export interface HevyConnectionInfo {
  username: string | null;
  status: HevyConnectionStatus;
  connectedAt: number;
  lastSyncAt: number | null;
  // aún bajando el historial (las 12 semanas recientes van primero)
  backfilling: boolean;
}

export interface HevyStatusResponse {
  // la conexión con hevy está configurada en este servidor
  available: boolean;
  healthConsent: boolean;
  connection: HevyConnectionInfo | null;
}

// solo lectura: jevi no registra series (las registra hevy), enlaza al entreno en hevy
export interface HevyWorkoutSummary {
  id: string;
  title: string;
  startTime: number;
  endTime: number;
  exercises: string[];
  url: string;
}

// del más reciente al más antiguo; next, el cursor (`before`) de la página siguiente, null en la última
export interface HevyWorkoutsResponse {
  workouts: HevyWorkoutSummary[];
  next: string | null;
}
// before: `<ms del inicio>.<id>` del último visto (sin id, todo lo anterior a ese instante); id: solo ese entreno
export const HEVY_WORKOUTS_QUERY = { before: 'before', id: 'id' } as const;

export interface PublicUser {
  id: number;
  email: string | null;
  name: string | null;
  locale: Locale | null;
  timezone: string | null;
  units: Units;
  showcase: boolean;
}

// los términos del titular: aceptados en la versión vigente, nunca aceptados o aceptados en una anterior
export const TERMS_STATUSES = ['accepted', 'new', 'changed'] as const;
export type TermsStatus = (typeof TERMS_STATUSES)[number];

// demo: la sesión es del escaparate sintético (solo lectura, con sus datos de demostración)
export interface MeResponse {
  user: PublicUser;
  readonly: boolean;
  demo: boolean;
  termsStatus: TermsStatus;
}

// el escaparate: si se puede abrir una sesión de demostración (GET status), abrirla (POST session) y el 403 de
// cualquier cosa que no sea leer
export const DEMO_PATHS = { status: '/api/demo', session: '/api/demo/session' } as const;
export interface DemoStatusResponse {
  available: boolean;
}
export const DEMO_READONLY_ERROR = 'demo_readonly';

export interface PrefsPatch {
  locale?: Locale;
  timezone?: string;
  units?: Units;
}

// sesión de login tal como la expone la api (token solo hasheado, forma de @platform/auth)
export interface SessionInfo {
  hash: string;
  createdAt: number;
  expiresAt: number;
  userAgent: string | null;
  current: boolean;
}

export interface SessionsResponse {
  sessions: SessionInfo[];
}

// motivos con los que el callback oidc vuelve a /login?error=
export const LOGIN_ERRORS = ['oidc', 'unconfigured'] as const;
export type LoginError = (typeof LOGIN_ERRORS)[number];

// path propio al que volver tras el login o una redirección. se resuelve contra el origen como lo haría el navegador
// (que descarta tabs y saltos de línea y lee \ como /) y solo vale si sigue en él; tampoco un resultado que empiece
// por // (/.//x se normaliza a //x, que el navegador leería como otro host). cualquier otra cosa, a la raíz
export const ROOT_PATH = '/';
const PROTOCOL_RELATIVE = '//';

export function safeOwnPath(value: string | null | undefined, origin: string): string {
  if (!value) return ROOT_PATH;
  try {
    const url = new URL(value, origin);
    const path = url.pathname + url.search + url.hash;
    return url.origin === new URL(origin).origin && !path.startsWith(PROTOCOL_RELATIVE) ? path : ROOT_PATH;
  } catch {
    return ROOT_PATH;
  }
}
