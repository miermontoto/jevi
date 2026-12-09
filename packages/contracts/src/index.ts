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
export const MIN_AGE_YEARS = 16;

// alcance de un borrado que se re-aplica tras restaurar un backup
export const DELETION_SCOPES = ['account', 'hevy'] as const;
export type DeletionScope = (typeof DELETION_SCOPES)[number];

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
