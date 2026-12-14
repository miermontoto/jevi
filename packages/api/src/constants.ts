// constantes de la api de jevi; lo que sale del entorno vive en config.ts
import { CONSENT_ERROR, NUTRITION_ERRORS } from '@jevi/contracts';

export const VERSION = '26w51c';
export const APP_NAME = 'jevi';

// cookies __Host-: solo https, path / y sin domain, así ningún subdominio hermano de *.mier.info las planta
export const SESSION_COOKIE = '__Host-jevi_session';
export const OIDC_STATE_COOKIE = '__Host-jevi_oidc';
// 30 días, sliding (se desliza al validar pasada la mitad)
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
export const SESSION_SWEEP_INTERVAL_MS = 24 * 60 * 60_000;
export const OIDC_STATE_TTL_S = 600;

export const DB_DEFAULT_PATH = './data/jevi.db';
// base de alimentos de referencia (pnpm foods:build): solo lectura; en la imagen va fuera del volumen de datos
export const FOODS_DB_DEFAULT_PATH = './data/foods.sqlite';

// backups cifrados con age a la clave pública de juan: uno al día, comprobado cada hora (un deploy no se salta el
// día); se guardan los 14 más recientes y el último de cada una de las 8 semanas iso más recientes
export const BACKUP = {
  checkMs: 60 * 60_000,
  intervalMs: 24 * 60 * 60_000,
  keepDaily: 14,
  keepWeekly: 8,
  fileMode: 0o600,
  dirDefault: '/app/backups',
} as const;
// jevi-20261214T031500Z.db.age: el sello utc del nombre ordena y fecha cada copia sin mirar el mtime
export const BACKUP_FILE_RE = /^jevi-(\d{8}T\d{6}Z)\.db\.age$/;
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
// fijados al crear la app oauth (el authorize no los lleva); se guardan con la conexión como constancia
export const HEVY_SCOPES = 'read-workout read-routine modify-routine read-exercise read-body-measurement read-profile';
// sin verificar en la documentación de hevy: ruta web de un entreno (el enlace "abrir en hevy")
export const HEVY_WORKOUT_URL = 'https://hevy.com/workout/';

// oauth: state atado a la sesión en una cookie __Host- corta; el callback vuelve a ajustes → hevy
export const HEVY_STATE_COOKIE = '__Host-jevi_hevy_state';
export const HEVY_STATE_TTL_S = 600;
// intentos de conexión pendientes en memoria a la vez (el tope por titular ya los limita)
export const HEVY_STATE_MAX_PENDING = 1_000;
// start y callback por titular: cada callback cuesta una llamada al endpoint de tokens
export const HEVY_CONNECT_LIMIT = { max: 5, windowMs: 10 * 60_000 } as const;
// forma conservadora de un code oauth (vschar sin espacios ni comillas): lo demás no llega a hevy
export const HEVY_CODE_PATTERN = /^[A-Za-z0-9._~+/=-]{1,512}$/;
export const HEVY_CALLBACK_PATH = '/api/hevy/oauth/callback';
export const HEVY_SETTINGS_PATH = '/settings/hevy';
// margen antes de la caducidad del access token (1 h) para refrescarlo
export const HEVY_TOKEN_SKEW_MS = 60_000;

// sync: primero las 12 semanas recientes, luego el resto por páginas en cada sondeo. los eventos se piden desde el
// watermark menos un solape; se sondea cada 30 min a quien usó jevi o entrenó en 7 días y a diario al resto. el
// tick del sondeo lleva jitter para no caer en el mismo minuto que todos
export const HEVY_BACKFILL_PRIORITY_MS = 12 * 7 * 24 * 60 * 60_000;
export const HEVY_EVENTS_OVERLAP_MS = 10 * 60_000;
export const HEVY_LAZY_PAGES_PER_SYNC = 30;
// páginas de un listado que se aplica entero (eventos, rutinas, plantillas) y de una pasada entre todos: lo que no
// quepa sigue en la siguiente
export const HEVY_LIST_MAX_PAGES = 20;
export const HEVY_PAGES_PER_RUN = 60;
// tope a un page_count de hevy (100k entrenos): uno inflado no fija nada
export const HEVY_MAX_PAGE_COUNT = 10_000;
// las rutinas no tienen feed de cambios: se releen cada 6 h (y al conectar)
export const HEVY_ROUTINES_REFRESH_MS = 6 * 3_600_000;
// con más plantillas que esto por traer, se recorre su listado (100 por página) en vez de pedirlas una a una
export const HEVY_TEMPLATE_LIST_THRESHOLD = 10;
export const HEVY_POLL = {
  tickMs: 5 * 60_000,
  jitterMs: 2 * 60_000,
  activeMs: 30 * 60_000,
  idleMs: 24 * 60 * 60_000,
  activeWindowMs: 7 * 24 * 60 * 60_000,
  // la actividad se anota como mucho una vez por hora
  touchMs: 60 * 60_000,
} as const;
export const HEVY_RECENT_WORKOUTS = 20;

// webhook de la app oauth: hmac-sha256 del cuerpo crudo con el client secret; 200 en < 5 s o reintenta (1, 5 y 15
// min), así que el mismo workoutId puede llegar varias veces
export const HEVY_SIGNATURE_HEADER = 'hevy-signature';
export const HEVY_SIGNATURE_PREFIX = 'sha256=';
export const HEVY_WEBHOOK_MAX_BYTES = 16 * 1024;
export const HEVY_WEBHOOK_PATH = '/api/hevy/webhook';
export const HEVY_WEBHOOK_DEDUPE_MS = 60 * 60_000;

// open food facts: solo GET /api/v2/product/{gtin}.json en un fallo de caché, con un user-agent que identifica la app
// sin datos personales. off admite 15 lecturas de producto por minuto y ip; jevi se queda en 12 entre todos, y cada
// titular en 6 búsquedas por minuto que salgan a off (un escaneo no agota el cupo de los demás). sin hueco o con off
// caído, la búsqueda queda pendiente y el trabajo de fondo la reintenta
export const OFF_PRODUCT_URL = 'https://world.openfoodfacts.org/api/v2/product/';
export const OFF_FIELDS = 'code,product_name,product_name_es,product_name_en,generic_name,brands,serving_quantity,nutriments';
export const OFF_BUDGET = { requests: 12, windowMs: 60_000 } as const;
export const OFF_USER_LIMIT = { max: 6, windowMs: 60_000 } as const;
export const OFF_REQUEST_TIMEOUT_MS = 8_000;
export const OFF_FOUND_TTL_MS = 30 * 24 * 60 * 60_000;
export const OFF_NOT_FOUND_TTL_MS = 7 * 24 * 60 * 60_000;
export const OFF_PRODUCT_STATUSES = ['found', 'not_found'] as const;
export type OffProductStatus = (typeof OFF_PRODUCT_STATUSES)[number];
export const OFF_PENDING = { tickMs: 15_000, batch: 6, retryBaseMs: 60_000, maxAttempts: 6 } as const;
// lo que la web espera antes de volver a preguntar por un pendiente
export const OFF_PENDING_RETRY_MS = 5_000;
// la home del user-agent si no hay PUBLIC_BASE_URL
export const APP_HOMEPAGE = 'https://jevi.mier.info';

// búsqueda de alimentos
export const FOOD_SEARCH_LIMIT = { default: 25, max: 50 } as const;
export const FOOD_QUERY_MAX_LENGTH = 100;
export const FOOD_NAME_MAX_LENGTH = 120;
export const MAX_MEAL_ITEMS = 30;
export const MAX_ITEM_GRAMS = 5_000;
// pesos que devuelve /api/weights sin rango explícito
export const WEIGHTS_DEFAULT_DAYS = 90;
export const WEIGHTS_MAX_DAYS = 3_660;

// sujetos del ledger de borrados: un titular o todos (purge-hevy --all)
export const DELETION_SUBJECT_USER_PREFIX = 'user:';
export const DELETION_SUBJECT_ALL = 'all';

// fuera del gate de sesión: sondas, login y lo que llega de máquinas con su propia auth. /.well-known queda fuera
// de /api y por tanto del gate; va en la lista por si el gate se monta más arriba
export const PRE_AUTH_PATHS: ReadonlySet<string> = new Set([
  '/api/health',
  '/api/version',
  '/api/hevy/oauth/callback',
  HEVY_WEBHOOK_PATH,
]);
export const PRE_AUTH_PREFIXES = ['/api/auth/', '/api/runner/', '/.well-known/'] as const;
// escrituras de máquinas (webhook firmado, daemon del runner): sin navegador no hay Sec-Fetch-Site
export const MACHINE_WRITE_PATHS: ReadonlySet<string> = new Set([HEVY_WEBHOOK_PATH]);
export const MACHINE_WRITE_PREFIXES = ['/api/runner/'] as const;

// claves vivas por limitador de ventana (rate-limit.ts)
export const RATE_LIMIT_MAX_KEYS = 10_000;

export const AUDIT_ACTIONS = ['login', 'logout', 'sessions.logout_others', 'hevy.connect', 'hevy.disconnect', 'health.purge'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
// filas borradas por tabla: nunca un valor
export type AuditCounts = Readonly<Record<string, number>>;

export const API_ERRORS = {
  duplicateSession: 'duplicate_session_cookie',
  crossSite: 'cross_site_request',
  readonly: 'readonly_session',
  invalid: 'invalid_request',
  notFound: 'not_found',
  badSignature: 'bad_signature',
  consent: CONSENT_ERROR,
  ...NUTRITION_ERRORS,
} as const;

export const HTTP_STATUS = {
  ok: 200,
  created: 201,
  noContent: 204,
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
  unprocessable: 422,
  tooManyRequests: 429,
} as const;
