// constantes de la api de jevi; lo que sale del entorno vive en config.ts
export const VERSION = '26w50a';
export const APP_NAME = 'jevi';

// cookies __Host-: solo https, path / y sin domain, así ningún subdominio hermano de *.mier.info las planta
export const SESSION_COOKIE = '__Host-jevi_session';
export const OIDC_STATE_COOKIE = '__Host-jevi_oidc';
// 30 días, sliding (se desliza al validar pasada la mitad)
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
export const SESSION_SWEEP_INTERVAL_MS = 24 * 60 * 60_000;
export const OIDC_STATE_TTL_S = 600;

export const DB_DEFAULT_PATH = './data/jevi.db';
export const OIDC_ISSUER_DEFAULT = 'https://id.mier.info';
export const OIDC_CALLBACK_PATH = '/api/auth/oidc/callback';
export const LOGIN_PATH = '/login';

// spec openapi publicada de hevy: base de los tipos generados (scripts/hevy-types.ts) y del aviso semanal de deriva
export const HEVY_SPEC_URL = 'https://developers.hevy.com/openapi.json';
export const HEVY_SPEC_CHECK_MS = 7 * 24 * 60 * 60_000;

// api de hevy (verificada en su portal de desarrolladores el 2026-12-09). hevy cuenta 1.000 peticiones por 5 min y
// por ip en ventanas fijas; jevi se queda en 800 en cualquier ventana de 5 min. un 429 no trae cuerpo ni Retry-After
export const HEVY_API_URL = 'https://api.hevyapp.com/v1';
export const HEVY_AUTHORIZE_URL = 'https://hevy.com/oauth/authorize';
export const HEVY_TOKEN_URL = 'https://hevy.com/api/token';
export const HEVY_BUDGET = { requests: 800, windowMs: 5 * 60_000 } as const;
export const HEVY_REQUEST_TIMEOUT_MS = 15_000;
// una llamada de usuario (el callback oauth) no espera más que esto a que el presupuesto deje hueco
export const HEVY_INTERACTIVE_WAIT_MS = 10_000;
export const HEVY_PAGE_SIZE = 10;
export const HEVY_TEMPLATE_PAGE_SIZE = 100;

// fuera del gate de sesión: sondas, login y lo que llega de máquinas con su propia auth. /.well-known queda fuera
// de /api y por tanto del gate; va en la lista por si el gate se monta más arriba
export const PRE_AUTH_PATHS: ReadonlySet<string> = new Set([
  '/api/health',
  '/api/version',
  '/api/hevy/oauth/callback',
  '/api/hevy/webhook',
]);
export const PRE_AUTH_PREFIXES = ['/api/auth/', '/api/runner/', '/.well-known/'] as const;
// escrituras de máquinas (webhook firmado, daemon del runner): sin navegador no hay Sec-Fetch-Site
export const MACHINE_WRITE_PATHS: ReadonlySet<string> = new Set(['/api/hevy/webhook']);
export const MACHINE_WRITE_PREFIXES = ['/api/runner/'] as const;

export const AUDIT_ACTIONS = ['login', 'logout', 'sessions.logout_others'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const API_ERRORS = {
  duplicateSession: 'duplicate_session_cookie',
  crossSite: 'cross_site_request',
  readonly: 'readonly_session',
  invalid: 'invalid_request',
  notFound: 'not_found',
} as const;

export const HTTP_STATUS = { noContent: 204, badRequest: 400, forbidden: 403, notFound: 404 } as const;
