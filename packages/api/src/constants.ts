// constantes de la api de jevi; lo que sale del entorno vive en config.ts
import { V0_FEATURE, type RunEffort } from '@platform/runner-protocol';
import { RUNNER_HOST_TOOL } from '@platform/runner-host';
import {
  ACCOUNT_ERRORS,
  AGENT_ERRORS,
  CONSENT_ERROR,
  DEMO_PATHS,
  DEMO_READONLY_ERROR,
  MEAL_LIBRARY_ERRORS,
  MEAL_PHOTO_MAX_BYTES,
  NUTRITION_ERRORS,
  ROUTINE_ERRORS,
  type AgentError,
  type AgentRunKind,
  type Goal,
} from '@jevi/contracts';

export const VERSION = '26w52d';
export const APP_NAME = 'jevi';

// cookies __Host-: solo https, path / y sin domain, así ningún subdominio hermano de *.mier.info las planta
export const SESSION_COOKIE = '__Host-jevi_session';
export const OIDC_STATE_COOKIE = '__Host-jevi_oidc';
// 30 días, sliding (se desliza al validar pasada la mitad)
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
export const SESSION_SWEEP_INTERVAL_MS = 24 * 60 * 60_000;
export const OIDC_STATE_TTL_S = 600;
// borrar la cuenta pide un login en mier id (auth_time del id_token) de hace 10 min o menos en la sesión: el step-up lo
// pide con prompt=login y max_age (nunca 0: mier id buclea con él) y el callback lo exige con la misma constante. el
// margen solo cubre un reloj del emisor adelantado
export const DELETE_REAUTH_MAX_AGE_S = 600;
export const OIDC_REAUTH_PROMPT = 'login';
export const AUTH_TIME_SKEW_MS = 60_000;
export const MS_PER_S = 1_000;

export const DB_DEFAULT_PATH = './data/jevi.db';
// base de alimentos de referencia (pnpm foods:build): solo lectura; en la imagen va fuera del volumen de datos
export const FOODS_DB_DEFAULT_PATH = './data/foods.sqlite';
export const MEDIA_DIR_DEFAULT = './data/media';

// backups cifrados con age a la clave pública de juan: uno al día, comprobado cada hora (un deploy no se salta el
// día); se guardan los 14 más recientes y el último de cada una de las 4 semanas iso más recientes, y ninguno llega a
// los 28 días (la política: un dato borrado no sobrevive en un backup más de eso, ni tras días sin copias): cada tick
// poda los de maxAgeMs - checkMs, así que ni el retraso de un tick los deja pasar
export const BACKUP = {
  checkMs: 60 * 60_000,
  intervalMs: 24 * 60 * 60_000,
  keepDaily: 14,
  keepWeekly: 4,
  maxAgeMs: 28 * 24 * 60 * 60_000,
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
// sin verificar en la documentación de hevy: rutas web de un entreno y de una rutina (los enlaces "abrir en hevy")
export const HEVY_WORKOUT_URL = 'https://hevy.com/workout/';
export const HEVY_ROUTINE_URL = 'https://hevy.com/routine/';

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
// tope de un id de hevy (entreno, rutina, plantilla) que llega en una petición
export const HEVY_ID_MAX_CHARS = 64;

// la escritura de rutinas en hevy (HEVY_ROUTINE_WRITE): apagada salvo on; un valor desconocido cuenta como off
export const HEVY_ROUTINE_WRITE = { on: 'on', off: 'off' } as const;
export type HevyRoutineWrite = (typeof HEVY_ROUTINE_WRITE)[keyof typeof HEVY_ROUTINE_WRITE];
// la spec documenta notes en el cuerpo del PUT de una rutina pero no en su GET: si el PUT reemplaza la rutina entera,
// escribirla sin ellas las borraría (y jevi nunca las vio para restaurarlas). mientras sea false, una rutina cuyo GET
// no trae notes no se escribe (failed shape); la prueba en vivo de CLAUDE.md decide si pasa a true
export const HEVY_PUT_KEEPS_ROUTINE_NOTES = false;
// probe-routine --put solo escribe en una rutina con esta marca en el título: la copia desechable de la prueba en vivo
export const HEVY_PROBE_TITLE_MARK = '[jevi-probe]';
// escritura de rutinas (j6a): cada PUT de rutina gasta además un hueco de su propio presupuesto entre todos (plan §6: ≤ 18
// por 5 min) y uno del tope del titular; ninguno espera (sin hueco, 429 y la propuesta sigue). cada aplicación son un GET,
// el PUT y el GET que lo verifica, del presupuesto general
export const HEVY_ROUTINE_PUT_BUDGET = { global: { requests: 18, windowMs: 5 * 60_000 }, perUser: { max: 6, windowMs: 5 * 60_000 } } as const;
// propuestas de código: la doble progresión sobre los entrenos de los últimos 120 días, solo con la última sesión del
// ejercicio en los últimos 28; las decididas se enseñan 14 días
export const ROUTINE_PROPOSALS = { historyDays: 120, recentDays: 28, shownMs: 14 * 24 * 60 * 60_000 } as const;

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
// /api/meals/parse por titular: de sobra para quien escribe y corrige, y un techo al coste de hasta 30 líneas por texto
export const MEAL_TEXT_LIMIT = { max: 20, windowMs: 5 * 60_000 } as const;
// pesos que devuelve /api/weights sin rango explícito
export const WEIGHTS_DEFAULT_DAYS = 90;
export const WEIGHTS_MAX_DAYS = 3_660;

// cuenta (j7a): filas por página de la exportación (una fila de hevy_workout lleva el entreno entero) y su tope por
// titular; el nombre del fichero que descarga la web
export const EXPORT_PAGE_ROWS = 200;
export const ACCOUNT_EXPORT_LIMIT = { max: 3, windowMs: 60 * 60_000 } as const;
export const ACCOUNT_EXPORT_FILE_PREFIX = 'jevi-export-';

// sujetos del ledger de borrados: un titular o todos (purge-hevy --all)
export const DELETION_SUBJECT_USER_PREFIX = 'user:';
export const DELETION_SUBJECT_ALL = 'all';
// un apunte del ledger prueba 3 años (con un 29 de febrero) que el borrado se hizo, la prescripción de la lopdgdd; el
// replay solo necesita los de BACKUP.maxAgeMs. se poda una vez al día
export const DELETION_LEDGER_RETENTION_MS = (3 * 365 + 1) * 24 * 60 * 60_000;
export const DELETION_LEDGER_PRUNE_INTERVAL_MS = 24 * 60 * 60_000;
// la fila de app_meta con el id de la instalación (la siembra la migración que crea la tabla)
export const INSTANCE_ID_KEY = 'instance_id';

// el escaparate (j7b): una cuenta sintética con historial de demostración etiquetado, sin login en mier id. su sub no
// lo puede emitir mier id (los suyos son uuid) y es lo que hace de una sesión una de demostración, mirado en cada
// petición. la sesión la abre cualquiera con DEMO_ENABLED=1 (POST DEMO_PATHS.session), dura DEMO_SESSION_TTL_MS sin
// deslizarse y solo lee: un middleware central responde 403 demo_readonly a todo método que no sea GET o HEAD (salvo
// salir de ella) y a las lecturas de DEMO_DENIED_* (exportar, borrar la cuenta y su step-up, sesiones, textos de consentimiento, código de barras de
// off, hevy, runners, oauth y /mcp)
export const DEMO_SUB = 'demo:showcase';
export const DEMO_SESSION_TTL_MS = 30 * 60_000;
// sesiones de demostración por cliente (su ip real, o su /64) y entre todos (por si la ip no llega)
export const DEMO_SESSION_LIMIT = { client: { max: 5, windowMs: 10 * 60_000 }, global: { max: 120, windowMs: 60 * 60_000 } } as const;
export const DEMO_SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);
export const DEMO_ALLOWED_WRITES: ReadonlySet<string> = new Set(['POST /api/auth/logout']);
export const DEMO_DENIED_PATHS: ReadonlySet<string> = new Set(['/api/account/export', '/api/account/delete', '/api/auth/oidc/reauth', '/api/sessions', '/api/consents/text', '/api/foods/barcode', '/mcp']);
export const DEMO_DENIED_PREFIXES = ['/api/hevy/oauth/', '/api/runner/', '/oauth/', '/.well-known/', '/mcp/'] as const;
// lo que siembra seed-demo: semanas de historial (las del plan, como mínimo), su semilla y la zona, el objetivo y la
// marca de sus consentimientos (nunca un sha256 de un texto servido: los distingue de los de una persona)
export const DEMO_SEED = { seed: 7, weeks: 10, minWeeks: 8, timezone: 'Europe/Madrid', consentMark: 'demo:seed' } as const;
export const DEMO_GOAL: Goal = { kind: 'cut', ratePctPerWeek: 0.5 };

// la ip real del cliente: nginx-proxy sobrescribe x-real-ip con $remote_addr (la misma en la que confía oauth-as)
export const REAL_IP_HEADER = 'x-real-ip';

// fuera del gate de sesión: sondas, login y lo que llega de máquinas con su propia auth. /.well-known queda fuera
// de /api y por tanto del gate; va en la lista por si el gate se monta más arriba
export const PRE_AUTH_PATHS: ReadonlySet<string> = new Set([
  '/api/health',
  '/api/version',
  '/api/hevy/oauth/callback',
  HEVY_WEBHOOK_PATH,
  DEMO_PATHS.status,
  DEMO_PATHS.session,
]);
export const PRE_AUTH_PREFIXES = ['/api/auth/', '/api/runner/', '/.well-known/'] as const;
// escrituras (`MÉTODO /ruta`) que no esperan a los términos: aceptarlos (o retirar un consentimiento), el idioma de la
// pantalla que los pide, cerrar las otras sesiones, borrar la cuenta y lo que reduce el tratamiento (desconectar hevy,
// desvincular una máquina, quitar una petición fija: la ruta no deja ponerla sin ellos). el logout es pre-auth y la
// exportación, una lectura
export const TERMS_EXEMPT_WRITES: readonly RegExp[] = [
  /^POST \/api\/consents(\/withdraw)?$/,
  /^PATCH \/api\/me$/,
  /^POST \/api\/sessions\/logout-others$/,
  /^POST \/api\/account\/delete$/,
  /^POST \/api\/hevy\/disconnect$/,
  /^DELETE \/api\/agent\/machines\/\d+$/,
  /^PUT \/api\/(weekly|workouts)\/standing$/,
];
// escrituras de máquinas (webhook firmado, daemon del runner): sin navegador no hay Sec-Fetch-Site
export const MACHINE_WRITE_PATHS: ReadonlySet<string> = new Set([HEVY_WEBHOOK_PATH]);
export const MACHINE_WRITE_PREFIXES = ['/api/runner/'] as const;

// claves vivas por limitador de ventana (rate-limit.ts)
export const RATE_LIMIT_MAX_KEYS = 10_000;

export const AUDIT_ACTIONS = [
  'login',
  // el step-up de borrar la cuenta: un login nuevo en mier id del mismo titular
  'reauth',
  'logout',
  'sessions.logout_others',
  'hevy.connect',
  'hevy.disconnect',
  'health.purge',
  'ai.purge',
  'runner.pair',
  'runner.confirm',
  'runner.unpair',
  // una estimación pedida: el cupo diario cuenta estas, que ninguna purga borra (retirar y volver a dar el
  // consentimiento no lo reinicia)
  'ai.estimate',
  // una revisión semanal pedida (el botón o el lunes): su cupo, como el de las estimaciones
  'ai.weekly',
  // la evaluación de un entreno pedida (el botón o tras sincronizarse uno nuevo): su cupo
  'ai.workout',
  // el titular marcó una salida de la ia como problemática (el control «informar» de su tarjeta)
  'ai.report',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
// filas borradas por tabla: nunca un valor
export type AuditCounts = Readonly<Record<string, number>>;

export const API_ERRORS = {
  duplicateSession: 'duplicate_session_cookie',
  crossSite: 'cross_site_request',
  readonly: 'readonly_session',
  demoReadonly: DEMO_READONLY_ERROR,
  invalid: 'invalid_request',
  notFound: 'not_found',
  badSignature: 'bad_signature',
  consent: CONSENT_ERROR,
  ...NUTRITION_ERRORS,
  ...MEAL_LIBRARY_ERRORS,
  ...AGENT_ERRORS,
  ...ROUTINE_ERRORS,
  ...ACCOUNT_ERRORS,
} as const;

export const HTTP_STATUS = {
  ok: 200,
  created: 201,
  noContent: 204,
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  accepted: 202,
  conflict: 409,
  payloadTooLarge: 413,
  unsupportedMedia: 415,
  unprocessable: 422,
  tooManyRequests: 429,
  unavailable: 503,
} as const;

// el http de cada motivo por el que no se aplicó una propuesta de rutina ahora (en hevy no cambió nada)
export const ROUTINE_ERROR_STATUS = {
  [API_ERRORS.notFound]: HTTP_STATUS.notFound,
  [API_ERRORS.closed]: HTTP_STATUS.conflict,
  [API_ERRORS.rateLimited]: HTTP_STATUS.tooManyRequests,
  [API_ERRORS.hevyUnavailable]: HTTP_STATUS.unavailable,
  [API_ERRORS.hevyDisconnected]: HTTP_STATUS.conflict,
  [API_ERRORS.hevyGate]: HTTP_STATUS.forbidden,
  [API_ERRORS.writeOff]: HTTP_STATUS.conflict,
} as const;
export type RoutineApplyError = keyof typeof ROUTINE_ERROR_STATUS;

// ---------- agentes (j5) ----------
// la puerta de ia de hevy (términos de hevy: sus datos solo llegan a una ia con su aprobación). none = solo las
// cuentas del responsable (HEVY_AI_OWNER_SUBS); on_demand y standing, las condiciones de la aprobación
export const HEVY_AI_APPROVALS = ['none', 'on_demand', 'standing'] as const;
export type HevyAiApproval = (typeof HEVY_AI_APPROVALS)[number];
export const HEVY_AI_APPROVAL_DEFAULT: HevyAiApproval = 'none';

// el runner que se vincula: un comando en la máquina del titular, con la versión fijada (nunca @latest: lo que se
// ejecuta lo elige jevi, no el registro). 0.57.0 es la primera con adjuntos, esfuerzo, lectura acotada y backend_info
export const RUNNER_VERSION = '0.57.0';
export const RUNNER_SETUP = { package: `duckhunt-runner@${RUNNER_VERSION}`, as: 'jevi' } as const;
export const AGENT_MAX_MACHINES = 2;
// sin ellas, upgrade_required: las de RUNNER_VERSION que jevi usa (lectura acotada a los adjuntos, esfuerzo por clase,
// la foto como adjunto)
export const AGENT_MIN_FEATURES: readonly string[] = [V0_FEATURE.toolsetV1, V0_FEATURE.model, V0_FEATURE.toolsetFsRead, V0_FEATURE.effort, V0_FEATURE.attachments];
// lo que lista el discovery de jevi: además, la cuenta del backend (la etiqueta «vía tu runner (proveedor)»)
export const AGENT_DISCOVERY_FEATURES: readonly string[] = [...AGENT_MIN_FEATURES, V0_FEATURE.backendInfo];
// el mcp de jevi en el run (mcpServers[].name), su ruta, la audiencia del token per-run en oauth-as y su scope
export const AGENT_MCP = { serverName: 'jevi', path: '/mcp', audience: 'mcp', scope: 'run' } as const;
// tope del cuerpo de /mcp y de llamadas por titular (un mensaje json-rpc por POST: cuenta mensajes, no peticiones)
export const AGENT_MCP_LIMITS = { bodyBytes: 256 * 1024, rate: { max: 120, windowMs: 60_000 } } as const;
// oauth-as del daemon: audiencias por ruta (solo la del runner se pide en /authorize) y registros dcr por ip y hora. su
// tope de cuerpo y el de /oauth/token por ip los pone oauth-as (va en la raíz: el tope de 1 MiB de /api no lo cubre)
export const RUNNER_OAUTH = { audience: 'runner', dcrPerIpPerHour: 20 } as const;
export const AGENT_RUNNER_WELL_KNOWN_PATH = '/.well-known/agent-runner';
// barrido del host: latidos, colas caducadas, retención (los runs con su feed, 90 días; plan §12) y lo de oauth-as
export const AGENT_SWEEP_INTERVAL_MS = 60_000;
export const AGENT_RUN_RETENTION_MS = 90 * 24 * 60 * 60_000;
// barcode_lookup por run: el cupo global de off (12/min) es de todos y un agente no lo agota
export const AGENT_BARCODE_LIMIT = { max: 8, windowMs: 60 * 60_000 } as const;
// el http de cada error de /api/agent y /api/meal-estimates
export const AGENT_ERROR_STATUS = {
  ai_consent: HTTP_STATUS.forbidden,
  no_runner: HTTP_STATUS.conflict,
  quota: HTTP_STATUS.tooManyRequests,
  machine_limit: HTTP_STATUS.conflict,
  closed: HTTP_STATUS.conflict,
  photo_type: HTTP_STATUS.unsupportedMedia,
  photo_too_large: HTTP_STATUS.payloadTooLarge,
  photo_invalid: HTTP_STATUS.unprocessable,
  week_open: HTTP_STATUS.conflict,
  hevy_gate: HTTP_STATUS.forbidden,
} as const satisfies Record<AgentError, number>;
// la foto de una comida (@platform/media): tope por lado (la web manda MEAL_PHOTO_CLIENT_PX), el cuerpo multipart que
// acepta su ruta (la foto y sus campos), cuánto vive tras cerrar su estimación (plan §12) y las subidas por titular
// (rechazadas incluidas: el cupo diario solo cuenta las aceptadas)
export const MEAL_PHOTO = {
  maxPx: 4096,
  bodyBytes: MEAL_PHOTO_MAX_BYTES + 64 * 1024,
  retentionMs: 30 * 24 * 60 * 60_000,
  path: '/api/meal-estimates/photo',
  uploadLimit: { max: 10, windowMs: 10 * 60_000 },
} as const;
// por qué cierra en failed un run cuyo turno acabó sin su artefacto (tras re-encolarlo una vez)
export const AGENT_RUN_ERRORS = { noProposal: 'no_proposal', noReply: 'no_reply', noEvaluation: 'no_evaluation', subjectGone: 'subject_gone' } as const;

// tools del mcp de jevi para los agentes (platformTools del toolset: sin prefijo)
export const AGENT_TOOL = {
  getContext: 'get_context',
  reply: 'reply',
  getMealInput: 'get_meal_input',
  getMealContext: 'get_meal_context',
  getMealPhoto: 'get_meal_photo',
  foodSearch: 'food_search',
  foodGet: 'food_get',
  barcodeLookup: 'barcode_lookup',
  getDayLog: 'get_day_log',
  proposeMeal: 'propose_meal',
  getExerciseHistory: 'get_exercise_history',
  getRoutine: 'get_routine',
  getMetricsBundle: 'get_metrics_bundle',
  getPriorEvaluations: 'get_prior_evaluations',
  submitEvaluation: 'submit_evaluation',
  proposeTargets: 'propose_targets',
  proposeRoutineChange: 'propose_routine_change',
  getWorkoutBundle: 'get_workout_bundle',
  getPriorWorkoutEvaluations: 'get_prior_workout_evaluations',
  submitWorkoutEvaluation: 'submit_workout_evaluation',
  // las del kit (questions-lite): preguntar al titular y leer su respuesta
  askUser: RUNNER_HOST_TOOL.ask,
  getAnswer: RUNNER_HOST_TOOL.answer,
} as const;
export type AgentToolName = (typeof AGENT_TOOL)[keyof typeof AGENT_TOOL];

// datos que toca una tool: nutrition (salud), hevy (la puerta de ia de hevy), photo (la foto de la comida) y question (el
// cupo de preguntas del run). sin scope, el registro pregunta por su acceso (read, write)
export const AGENT_TOOL_SCOPE = { nutrition: 'nutrition', hevy: 'hevy', photo: 'photo', question: 'question' } as const;
export type AgentToolScope = (typeof AGENT_TOOL_SCOPE)[keyof typeof AGENT_TOOL_SCOPE];
export const AGENT_TOOL_SCOPES: Readonly<Record<AgentToolName, AgentToolScope | null>> = {
  get_context: null,
  reply: null,
  get_meal_input: AGENT_TOOL_SCOPE.nutrition,
  get_meal_context: AGENT_TOOL_SCOPE.nutrition,
  get_meal_photo: AGENT_TOOL_SCOPE.photo,
  food_search: AGENT_TOOL_SCOPE.nutrition,
  food_get: AGENT_TOOL_SCOPE.nutrition,
  barcode_lookup: AGENT_TOOL_SCOPE.nutrition,
  get_day_log: AGENT_TOOL_SCOPE.nutrition,
  propose_meal: AGENT_TOOL_SCOPE.nutrition,
  get_exercise_history: AGENT_TOOL_SCOPE.hevy,
  get_routine: AGENT_TOOL_SCOPE.hevy,
  // el bundle y las evaluaciones previas filtran sus campos de hevy con la puerta (nutritionOnly, hevy_derived)
  get_metrics_bundle: AGENT_TOOL_SCOPE.nutrition,
  get_prior_evaluations: AGENT_TOOL_SCOPE.nutrition,
  submit_evaluation: AGENT_TOOL_SCOPE.nutrition,
  propose_targets: AGENT_TOOL_SCOPE.nutrition,
  propose_routine_change: AGENT_TOOL_SCOPE.hevy,
  // el entreno entero sale de hevy
  get_workout_bundle: AGENT_TOOL_SCOPE.hevy,
  get_prior_workout_evaluations: AGENT_TOOL_SCOPE.hevy,
  submit_workout_evaluation: AGENT_TOOL_SCOPE.hevy,
  ask_user: AGENT_TOOL_SCOPE.question,
  get_answer: null,
};

// cada clase de run (plan §9): modelo y esfuerzo, tope del segmento (pasado él y RUN_SEGMENT_GRACE_MS, el kit lo cierra
// como failed y el token per-run muere con él), caducidad en cola y sus tools antes de la puerta. health: sus tools leen
// datos de salud (sin ese consentimiento, choose no la reclama); hevy: solo trabaja con la puerta de ia de hevy abierta.
// las evaluaciones pueden preguntar al titular (ask_user, hasta AGENT_QUESTIONS_PER_RUN por run). el lunes de weekly y
// la petición fija de workout: bajo HEVY_AI_APPROVAL on_demand no se programan, solo el botón
export const AGENT_KIND = {
  ping: { model: 'haiku', effort: 'low', timeoutMs: 2 * 60_000, ttlMs: 60 * 60_000, health: false, hevy: false, tools: [AGENT_TOOL.getContext, AGENT_TOOL.reply] },
  meal: {
    model: 'sonnet',
    health: true,
    hevy: false,
    effort: 'low',
    timeoutMs: 5 * 60_000,
    ttlMs: 6 * 60 * 60_000,
    tools: [
      AGENT_TOOL.getContext,
      AGENT_TOOL.getMealInput,
      AGENT_TOOL.getMealContext,
      AGENT_TOOL.getMealPhoto,
      AGENT_TOOL.foodSearch,
      AGENT_TOOL.foodGet,
      AGENT_TOOL.barcodeLookup,
      AGENT_TOOL.getDayLog,
      AGENT_TOOL.proposeMeal,
    ],
  },
  weekly: {
    model: 'opus',
    health: true,
    hevy: false,
    effort: 'high',
    timeoutMs: 20 * 60_000,
    ttlMs: 48 * 60 * 60_000,
    tools: [
      AGENT_TOOL.getContext,
      AGENT_TOOL.getDayLog,
      AGENT_TOOL.getExerciseHistory,
      AGENT_TOOL.getRoutine,
      AGENT_TOOL.getMetricsBundle,
      AGENT_TOOL.getPriorEvaluations,
      AGENT_TOOL.submitEvaluation,
      AGENT_TOOL.proposeTargets,
      AGENT_TOOL.proposeRoutineChange,
      AGENT_TOOL.askUser,
      AGENT_TOOL.getAnswer,
    ],
  },
  workout: {
    model: 'sonnet',
    health: true,
    hevy: true,
    effort: 'medium',
    timeoutMs: 10 * 60_000,
    ttlMs: 48 * 60 * 60_000,
    tools: [AGENT_TOOL.getContext, AGENT_TOOL.getWorkoutBundle, AGENT_TOOL.getPriorWorkoutEvaluations, AGENT_TOOL.submitWorkoutEvaluation, AGENT_TOOL.askUser, AGENT_TOOL.getAnswer],
  },
} as const satisfies Record<AgentRunKind, { model: string; effort: RunEffort; timeoutMs: number; ttlMs: number; health: boolean; hevy: boolean; tools: readonly AgentToolName[] }>;
// orden en que una máquina reclama la cola del titular (choose)
export const AGENT_KIND_PRIORITY: readonly AgentRunKind[] = ['meal', 'ping', 'workout', 'weekly'];
// preguntas al titular por run (ask_user): una basta para aclarar; su caducidad es la del kit (QUESTION_TTL_MS)
export const AGENT_QUESTIONS_PER_RUN = 1;
// las últimas tools de jevi que enseña el feed en vivo de un run
export const AGENT_FEED_LIMIT = 40;

// cupos por titular: estimaciones de comida en 24 h y pings por hora
export const MEAL_ESTIMATE_DAILY_QUOTA = 30;
export const MEAL_ESTIMATE_QUOTA_WINDOW_MS = 24 * 60 * 60_000;
// una propuesta de comida que nadie confirma ni descarta caduca a los 7 días (su foto sigue MEAL_PHOTO.retentionMs)
export const MEAL_ESTIMATE_STALE_MS = 7 * 24 * 60 * 60_000;
export const PING_LIMIT = { max: 5, windowMs: 60 * 60_000 } as const;

// la revisión semanal (plan §9): una por titular en 24 h (botón o lunes, contadas en el audit), el lunes desde las
// 06:00 de su zona (el tick lo mira cada 30 min), las evaluaciones previas que ve el agente, sus intentos de
// submit_evaluation y los cambios de rutina por evaluación
export const WEEKLY = {
  dailyQuota: 1,
  quotaWindowMs: 24 * 60 * 60_000,
  tickMs: 30 * 60_000,
  mondayHour: 6,
  priorEvaluations: 4,
  maxAttempts: 3,
  routineChanges: 3,
} as const;
// la evaluación de un entreno (j6b): una por titular en 24 h (botón o tras sincronizarse uno nuevo, contadas en el audit),
// la petición fija solo para un entreno empezado tras pedirla y hace menos de freshMs, las evaluaciones previas que ve
// el agente y sus intentos de submit_workout_evaluation
export const WORKOUT = {
  dailyQuota: 1,
  quotaWindowMs: 24 * 60 * 60_000,
  freshMs: 24 * 60 * 60_000,
  priorEvaluations: 3,
  maxAttempts: 3,
} as const;
// el lint de una evaluación: un número citado vale si está a un 1 % de uno del bundle (o es uno suyo redondeado), y
// los enteros pequeños (días, series, puntuaciones) no se comprueban
export const WEEKLY_LINT = { tolerance: 0.01, freeIntegerMax: 10 } as const;

// lo que entra por una tool como texto que no es de jevi (nombres de off, títulos de hevy, la respuesta del agente):
// recortado y sin caracteres de control
export const AGENT_TEXT_MAX = { name: 120, reply: 1_000 } as const;
export const FOOD_SEARCH_AGENT_LIMIT = 15;
export const AGENT_RECENT_ITEMS = 20;
export const HEVY_HISTORY = { sessions: 5, maxSessions: 10, scanWorkouts: 200 } as const;

// cordura de una propuesta: gramos frente a la ración de referencia (o un tope sin ella), anchura del rango y energía
// de la comida entera. son avisos, no rechazos: el agente puede corregir y volver a proponer
export const PROPOSAL_SANITY = { maxPortionMultiple: 5, minPortionMultiple: 0.05, noPortionMaxG: 1_000, wideRangeRatio: 3, mealKcalWarn: 2_500 } as const;
