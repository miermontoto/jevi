// vocabulario compartido entre la api y la web: enums de dominio y las formas que viajan por /api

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
// rgpd art. 9: sin él no se conecta hevy, no se sincroniza y retirarlo purga lo derivado de hevy
export const HEALTH_DATA_CONSENT = 'health_data' satisfies ConsentKind;
// versión vigente de los textos que se consienten (los legales siguen en borrador hasta su revisión). solo cuenta un
// consentimiento de esta versión: cambiarla pide consentir otra vez
export const CONSENT_VERSION = 'draft-2026-12-09';
export const SHA256_HEX_LENGTH = 64;

// el sha256 es del texto exacto que vio el titular, en su idioma
export interface ConsentRequest {
  kind: ConsentKind;
  version: string;
  textSha256: string;
}
export interface ConsentWithdrawRequest {
  kind: ConsentKind;
}
export const MIN_AGE_YEARS = 16;

// alcance de un borrado que se re-aplica tras restaurar un backup
export const DELETION_SCOPES = ['account', 'hevy'] as const;
export type DeletionScope = (typeof DELETION_SCOPES)[number];

// origen de un peso; precedencia manual > dispositivo > hevy
export const WEIGHT_SOURCES = ['manual', 'hevy', 'healthkit', 'health_connect'] as const;
export type WeightSource = (typeof WEIGHT_SOURCES)[number];

// broken: hevy rechazó el refresh token (acceso retirado o rotación perdida) y hace falta reconectar
export const HEVY_CONNECTION_STATUSES = ['active', 'broken'] as const;
export type HevyConnectionStatus = (typeof HEVY_CONNECTION_STATUSES)[number];

// motivos con los que el callback oauth de hevy vuelve a ajustes (?error=); ?connected marca el éxito
export const HEVY_CONNECT_ERRORS = ['unconfigured', 'readonly', 'consent', 'denied', 'state', 'session', 'exchange', 'linked_elsewhere', 'rate_limited'] as const;
export type HevyConnectError = (typeof HEVY_CONNECT_ERRORS)[number];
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

export interface HevyWorkoutsResponse {
  workouts: HevyWorkoutSummary[];
}

export interface PublicUser {
  id: number;
  email: string | null;
  name: string | null;
  locale: Locale | null;
  timezone: string | null;
  units: Units;
  showcase: boolean;
}

export interface MeResponse {
  user: PublicUser;
  readonly: boolean;
}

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

// lunes (yyyy-mm-dd) de la semana iso de un instante en una zona horaria
const LOCAL_DATE_LOCALE = 'en-CA';
const DAYS_PER_WEEK = 7;
const MS_PER_DAY = 86_400_000;
const ISO_DATE_LENGTH = 10;
export function isoWeekStart(ms: number, timeZone: string): string {
  const local = new Intl.DateTimeFormat(LOCAL_DATE_LOCALE, { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
  const day = new Date(`${local}T00:00:00Z`);
  const sinceMonday = (day.getUTCDay() + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK;
  return new Date(day.getTime() - sinceMonday * MS_PER_DAY).toISOString().slice(0, ISO_DATE_LENGTH);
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
