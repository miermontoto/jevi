// esquema drizzle de jevi (sqlite). cada tabla de usuario lleva user_id y sus queries filtran por él
// (owner-scope.test.ts). timestamps en ms (timestamp_ms), como la tabla de sesiones de la plataforma.
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { defineOAuthTables } from '@platform/oauth-as';
import { defineRunnerHostTables } from '@platform/runner-host';
import {
  AGENT_OPT_IN_KINDS,
  BMR_SEXES,
  CONFIRMED_MEAL,
  CONSENT_KINDS,
  DAY_COMPLETENESS,
  DELETION_SCOPES,
  FOOD_SOURCES,
  GOAL_KINDS,
  HEVY_CONNECTION_STATUSES,
  ITEM_SOURCES,
  LOCALES,
  MEAL_ESTIMATE_STATUSES,
  MEAL_INPUT_KINDS,
  MEAL_ITEM_BASES,
  MEAL_SLOTS,
  MEAL_STATUSES,
  ROUTINE_FAILURES,
  ROUTINE_PROPOSAL_SOURCES,
  ROUTINE_PROPOSAL_STATUSES,
  UNITS,
  WEEKLY_PROPOSAL_KINDS,
  WEEKLY_PROPOSAL_STATUSES,
  WEEKLY_STATUSES,
  WEEKLY_TRIGGERS,
  WEIGHT_SOURCES,
  type Goal,
  type MealProposal,
  type Nutrients,
  type RoutineChange,
  type RoutineChangeProposal,
  type RoutineEvidence,
  type TargetsProposal,
  type UserTargets,
  type WeekBundle,
  type WeeklyEvaluation,
  type WorkoutBundle,
  type WorkoutEvaluation,
} from '@jevi/contracts';
import { AUDIT_ACTIONS, OFF_PRODUCT_STATUSES, type AuditCounts } from '../constants.js';
import { RH_EXTEND } from './rh-extend.js';

// procedencia: toda fila sacada de hevy lleva hevy_derived = 1. la desconexión y purge-hevy borran las marcadas, y
// el test de purga recorre toda tabla con esa columna
const hevyDerived = (fromHevy = true) => integer('hevy_derived', { mode: 'boolean' }).notNull().default(fromHevy);

// ---------- identidad ----------

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  // subject del id_token de mier id: la clave del titular
  oidcSub: text('oidc_sub').notNull().unique(),
  email: text('email'),
  name: text('name'),
  // null = nunca elegido: el cliente siembra el suyo en el primer arranque
  locale: text('locale', { enum: LOCALES }),
  timezone: text('timezone'),
  units: text('units', { enum: UNITS }).notNull().default('metric'),
  bmrSex: text('bmr_sex', { enum: BMR_SEXES }),
  birthYear: integer('birth_year'),
  heightCm: real('height_cm'),
  // cuenta del escaparate sintético (datos demo etiquetados)
  showcase: integer('showcase', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

// las columnas canónicas de defineSessionTable (@platform/auth) más readonly (la sesión del escaparate no escribe) y
// auth_time: el del id_token verificado de mier id (cuándo entró allí, no en jevi), del login o del step-up de borrar la
// cuenta; null sin login de mier id (escaparate, sesiones de antes de la columna)
export const authSession = sqliteTable(
  'auth_session',
  {
    token: text('token').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    userAgent: text('user_agent'),
    readonly: integer('readonly', { mode: 'boolean' }).notNull().default(false),
    authTime: integer('auth_time', { mode: 'timestamp_ms' }),
  },
  (t) => [index('idx_session_expires').on(t.expiresAt), index('idx_session_user').on(t.userId)],
);

// ledger de consentimientos: filas append-only; withdrawn_at cierra la vigencia (retirada o nueva versión).
// como mucho un consentimiento vigente por titular y tipo. el sha256 lo calcula el servidor del texto que sirvió en
// ese idioma (null en filas de antes de la columna)
export const consents = sqliteTable(
  'consents',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: CONSENT_KINDS }).notNull(),
    version: text('version').notNull(),
    textSha256: text('text_sha256').notNull(),
    locale: text('locale', { enum: LOCALES }),
    grantedAt: integer('granted_at', { mode: 'timestamp_ms' }).notNull(),
    withdrawnAt: integer('withdrawn_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    index('idx_consents_user').on(t.userId, t.kind),
    uniqueIndex('uq_consents_active').on(t.userId, t.kind).where(sql`withdrawn_at is null`),
  ],
);

// acciones de seguridad del titular (sin valores de salud): una purga apunta solo cuántas filas borró de cada tabla
export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    action: text('action', { enum: AUDIT_ACTIONS }).notNull(),
    counts: text('counts', { mode: 'json' }).$type<AuditCounts>(),
    at: integer('at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('idx_audit_user_at').on(t.userId, t.at)],
);

// datos de esta instalación: instance_id, aleatorio, lo siembra la migración que crea la tabla y viaja en cada backup;
// replay-ledger rechaza un --from de otra instalación
export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

// borrados hechos: sobrevive al titular (sin fk) y se re-aplica tras restaurar un backup (replay-ledger). un borrado es
// (sujeto, alcance, instante): el replay lo copia tal cual y no lo repite
export const deletionLedger = sqliteTable(
  'deletion_ledger',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    subject: text('subject').notNull(),
    scope: text('scope', { enum: DELETION_SCOPES }).notNull(),
    at: integer('at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('idx_deletion_subject').on(t.subject), uniqueIndex('uq_deletion_ledger').on(t.subject, t.scope, t.at)],
);

// ---------- hevy ----------
// un titular, una cuenta de hevy (y al revés: re-enlazar una cuenta ya enlazada pide confirmación). tokens sellados
// con la secret box; el refresh token rota en cada uso
export const hevyConnection = sqliteTable('hevy_connection', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  hevyUserId: text('hevy_user_id').notNull().unique(),
  username: text('username'),
  accessEnc: text('access_enc').notNull(),
  refreshEnc: text('refresh_enc').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  scopes: text('scopes').notNull(),
  status: text('status', { enum: HEVY_CONNECTION_STATUSES }).notNull().default('active'),
  // inicio del último sondeo de eventos aplicado; null hasta acabar el backfill de las 12 semanas recientes
  eventsWatermark: integer('events_watermark', { mode: 'timestamp_ms' }),
  // eventos que no cupieron en una pasada: siguiente página con el mismo since, y cuándo empezó ese recorrido (será
  // el watermark al acabarlo)
  eventsPage: integer('events_page'),
  eventsWalkAt: integer('events_walk_at', { mode: 'timestamp_ms' }),
  routinesSyncedAt: integer('routines_synced_at', { mode: 'timestamp_ms' }),
  // siguiente página del backfill perezoso del resto del historial; null = completo
  workoutsPage: integer('workouts_page'),
  measurementsPage: integer('measurements_page'),
  lastSyncAt: integer('last_sync_at', { mode: 'timestamp_ms' }),
  // uso de jevi o un entreno nuevo (webhook): decide si se sondea cada 30 min o a diario
  lastActiveAt: integer('last_active_at', { mode: 'timestamp_ms' }),
  connectedAt: integer('connected_at', { mode: 'timestamp_ms' }).notNull(),
  hevyDerived: hevyDerived(),
});

// last write wins sobre updated_at/deleted_at de hevy. un borrado deja lápida (sin payload) para que un evento
// viejo no lo resucite; input_hash detecta cambios reales
export const hevyWorkout = sqliteTable(
  'hevy_workout',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    title: text('title'),
    startTime: integer('start_time', { mode: 'timestamp_ms' }),
    endTime: integer('end_time', { mode: 'timestamp_ms' }),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
    payloadJson: text('payload_json'),
    inputHash: text('input_hash'),
    syncedAt: integer('synced_at', { mode: 'timestamp_ms' }).notNull(),
    hevyDerived: hevyDerived(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.id] }), index('idx_hevy_workout_start').on(t.userId, t.startTime)],
);

// copia del listado completo de rutinas: lo que ya no sale en él se borra
export const hevyRoutine = sqliteTable(
  'hevy_routine',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    title: text('title'),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }),
    payloadJson: text('payload_json').notNull(),
    syncedAt: integer('synced_at', { mode: 'timestamp_ms' }).notNull(),
    hevyDerived: hevyDerived(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.id] })],
);

// plantillas de ejercicio que referencian sus entrenos y rutinas (las propias de cada cuenta incluidas)
export const hevyTemplate = sqliteTable(
  'hevy_template',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    title: text('title'),
    type: text('type'),
    primaryMuscleGroup: text('primary_muscle_group'),
    secondaryMuscleGroups: text('secondary_muscle_groups', { mode: 'json' }).$type<string[]>(),
    equipment: text('equipment'),
    isCustom: integer('is_custom', { mode: 'boolean' }).notNull().default(false),
    syncedAt: integer('synced_at', { mode: 'timestamp_ms' }).notNull(),
    hevyDerived: hevyDerived(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.id] })],
);

// semanas iso (lunes local) cuyo cálculo derivado quedó viejo por un entreno nuevo, editado o borrado
export const hevyStaleWeek = sqliteTable(
  'hevy_stale_week',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    weekStart: text('week_start').notNull(),
    markedAt: integer('marked_at', { mode: 'timestamp_ms' }).notNull(),
    hevyDerived: hevyDerived(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.weekStart] })],
);

// ---------- cuerpo ----------
// un peso por titular, día local y origen; los de hevy salen de sus body_measurements
export const weightEntry = sqliteTable(
  'weight_entry',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    localDate: text('local_date').notNull(),
    kg: real('kg').notNull(),
    fatPct: real('fat_pct'),
    source: text('source', { enum: WEIGHT_SOURCES }).notNull(),
    hevyDerived: hevyDerived(false),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('uq_weight_entry').on(t.userId, t.localDate, t.source)],
);

// ---------- comida ----------
// kcal y macros obligatorios, el resto null si la fuente no lo da: por 100 g en user_food, de la línea en meal_item,
// recipe_item y saved_meal_item
const nutrientColumns = () => ({
  kcal: real('kcal').notNull(),
  protein: real('protein').notNull(),
  carbs: real('carbs').notNull(),
  fat: real('fat').notNull(),
  fiber: real('fiber'),
  sugars: real('sugars'),
  satFat: real('sat_fat'),
  salt: real('salt'),
  alcohol: real('alcohol'),
});

// alimentos propios del titular (por 100 g), con su código de barras si lo tiene: un escaneo los encuentra antes que off
export const userFood = sqliteTable(
  'user_food',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    // aliasKey(name): el nombre exacto de una línea de texto se busca por índice. null solo en filas de antes de la
    // columna hasta que las rellena la apertura de la db (db/name-keys.ts)
    nameKey: text('name_key'),
    brand: text('brand'),
    ean: text('ean'),
    servingG: real('serving_g'),
    ...nutrientColumns(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    index('idx_user_food_user').on(t.userId),
    index('idx_user_food_name_key').on(t.userId, t.nameKey),
    uniqueIndex('uq_user_food_ean').on(t.userId, t.ean).where(sql`ean is not null`),
  ],
);

// un acto de registro (una o varias líneas) en un día local y un momento del día. eaten_at solo si se registró el
// mismo día; el estado sirve al ciclo de los agentes (j5): el registro manual nace confirmado
export const meal = sqliteTable(
  'meal',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    localDate: text('local_date').notNull(),
    slot: text('slot', { enum: MEAL_SLOTS }).notNull(),
    eatenAt: integer('eaten_at', { mode: 'timestamp_ms' }),
    status: text('status', { enum: MEAL_STATUSES }).notNull().default(CONFIRMED_MEAL),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('idx_meal_user_date').on(t.userId, t.localDate)],
);

// línea de una comida con la foto de sus nutrientes al registrarla: editar o borrar el alimento no la cambia
export const mealItem = sqliteTable(
  'meal_item',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    mealId: integer('meal_id')
      .notNull()
      .references(() => meal.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    foodRef: text('food_ref'),
    source: text('source', { enum: ITEM_SOURCES }).notNull(),
    name: text('name').notNull(),
    brand: text('brand'),
    grams: real('grams'),
    basis: text('basis', { enum: MEAL_ITEM_BASES }).notNull(),
    ...nutrientColumns(),
  },
  // food_ref puede ser nulo: la exportación pagina por idx_meal_item_user (titular y rowid)
  (t) => [index('idx_meal_item_meal').on(t.mealId), index('idx_meal_item_user_ref').on(t.userId, t.foodRef), index('idx_meal_item_user').on(t.userId)],
);

// completitud declarada de un día (sin fila: parcial con algo registrado, sin registrar si no)
export const dayLog = sqliteTable(
  'day_log',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    localDate: text('local_date').notNull(),
    completeness: text('completeness', { enum: DAY_COMPLETENESS }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.localDate] })],
);

// receta del titular: en cuántas raciones sale y, si se pesó, su peso cocinado (reparte los nutrientes por gramo)
export const recipe = sqliteTable(
  'recipe',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    // aliasKey(name), como el de user_food
    nameKey: text('name_key').notNull(),
    servings: real('servings').notNull(),
    cookedWeightG: real('cooked_weight_g'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('idx_recipe_user_name_key').on(t.userId, t.nameKey)],
);

// ingrediente de una receta con sus gramos en crudo y la foto de sus nutrientes al guardarla, como meal_item
export const recipeItem = sqliteTable(
  'recipe_item',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    recipeId: integer('recipe_id')
      .notNull()
      .references(() => recipe.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    foodRef: text('food_ref').notNull(),
    source: text('source', { enum: FOOD_SOURCES }).notNull(),
    name: text('name').notNull(),
    brand: text('brand'),
    grams: real('grams').notNull(),
    ...nutrientColumns(),
  },
  // por titular: la exportación pagina por él (con el rowid que cierra el índice)
  (t) => [index('idx_recipe_item_recipe').on(t.recipeId), index('idx_recipe_item_user').on(t.userId)],
);

// comida guardada para volver a registrarla de un toque: copia de las líneas de un día y momento (con su foto)
export const savedMeal = sqliteTable(
  'saved_meal',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slot: text('slot', { enum: MEAL_SLOTS }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('idx_saved_meal_user').on(t.userId)],
);

export const savedMealItem = sqliteTable(
  'saved_meal_item',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    savedMealId: integer('saved_meal_id')
      .notNull()
      .references(() => savedMeal.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    foodRef: text('food_ref'),
    source: text('source', { enum: ITEM_SOURCES }).notNull(),
    name: text('name').notNull(),
    brand: text('brand'),
    grams: real('grams'),
    basis: text('basis', { enum: MEAL_ITEM_BASES }).notNull(),
    ...nutrientColumns(),
  },
  (t) => [index('idx_saved_meal_item_meal').on(t.savedMealId), index('idx_saved_meal_item_user').on(t.userId)],
);

// ---------- open food facts ----------
// caché privada de productos (odbl: no se exporta ni se enseña cuándo se escaneó). guarda la forma normalizada, no
// el json de off; not_found es la caché negativa
export interface OffProductData {
  name: string | null;
  names: Partial<Record<string, string>>;
  brand: string | null;
  servingG: number | null;
  per100: Nutrients | null;
}

export const offProduct = sqliteTable('off_product', {
  ean: text('ean').primaryKey(),
  status: text('status', { enum: OFF_PRODUCT_STATUSES }).notNull(),
  data: text('data', { mode: 'json' }).$type<OffProductData>(),
  fetchedAt: integer('fetched_at', { mode: 'timestamp_ms' }).notNull(),
});

// búsquedas que no cupieron en el cupo de off o fallaron: el trabajo de fondo las reintenta con espera creciente
export const offPending = sqliteTable(
  'off_pending',
  {
    ean: text('ean').primaryKey(),
    attempts: integer('attempts').notNull().default(0),
    nextAt: integer('next_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('idx_off_pending_next').on(t.nextAt)],
);

// productos de off que cada titular obtuvo al buscar su código: sin esta fila (ni una línea registrada con él), su
// referencia off:<ean> no resuelve aunque esté en la caché global, que así no delata lo que escanean otros
export const offSeen = sqliteTable(
  'off_seen',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    ean: text('ean').notNull(),
    firstSeenAt: integer('first_seen_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.ean] })],
);

// ---------- agentes ----------
// una comida que el titular pidió estimar a su agente (texto, dictado o foto). la propuesta del agente vive aquí y no
// cuenta hasta que el titular la confirma: entonces se registra como cualquier comida (meal_id) y el día la suma
export const mealEstimate = sqliteTable(
  'meal_estimate',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    localDate: text('local_date').notNull(),
    slot: text('slot', { enum: MEAL_SLOTS }).notNull(),
    input: text('input', { enum: MEAL_INPUT_KINDS }).notNull(),
    // lo que escribió o dictó el titular, recortado y sin caracteres de control
    inputText: text('input_text'),
    status: text('status', { enum: MEAL_ESTIMATE_STATUSES }).notNull().default('estimating'),
    // el run del agente (rh_run.id). sin fk, como en agent_food_ref y agent_reply: el host falso de desarrollo guarda
    // sus runs en memoria
    runId: integer('run_id'),
    // ya se re-encoló una vez por acabar sin propuesta
    requeued: integer('requeued', { mode: 'boolean' }).notNull().default(false),
    proposal: text('proposal', { mode: 'json' }).$type<MealProposal>(),
    aiModel: text('ai_model'),
    aiProvider: text('ai_provider'),
    // la comida que salió al confirmar
    mealId: integer('meal_id').references(() => meal.id, { onDelete: 'set null' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('idx_meal_estimate_user_date').on(t.userId, t.localDate), index('idx_meal_estimate_user_run').on(t.userId, t.runId)],
);

// alimentos que un run vio por sus tools (búsqueda, ficha, código de barras, contexto): propose_meal solo acepta
// estos. persistido, no en memoria del host: sobrevive a un reinicio con el run en vuelo
export const agentFoodRef = sqliteTable(
  'agent_food_ref',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    runId: integer('run_id').notNull(),
    foodRef: text('food_ref').notNull(),
    seenAt: integer('seen_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.runId, t.foodRef] })],
);

// texto plano que un agente deja al titular con la tool reply (el ping del asistente de vinculación): una por run
export const agentReply = sqliteTable(
  'agent_reply',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    runId: integer('run_id').notNull(),
    body: text('body').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('uq_agent_reply_user_run').on(t.userId, t.runId)],
);

// la foto de una estimación ya sin metadatos (@platform/media): la fila la cita por su sha256 en el almacén de blobs
// por contenido, que borra el blob que ya no cita ninguna fila
export const mealPhoto = sqliteTable(
  'meal_photo',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    estimateId: integer('estimate_id')
      .notNull()
      .references(() => mealEstimate.id, { onDelete: 'cascade' }),
    // su ordinal entre los adjuntos del run (V0Attachment.n)
    n: integer('n').notNull(),
    sha256: text('sha256').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('uq_meal_photo_estimate_n').on(t.estimateId, t.n), index('idx_meal_photo_user').on(t.userId), index('idx_meal_photo_sha').on(t.sha256)],
);

// aviso de cada máquina vinculada (rh_runner.id), visible con su revocación hasta que el titular lo descarta
export const runnerNotice = sqliteTable(
  'runner_notice',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    runnerId: integer('runner_id').notNull(),
    label: text('label'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    dismissedAt: integer('dismissed_at', { mode: 'timestamp_ms' }),
  },
  (t) => [uniqueIndex('uq_runner_notice').on(t.userId, t.runnerId)],
);

// los clientes dcr con los que el titular vinculó una máquina, vinculada aún o ya no (desvincular borra rh_runner y sus
// tokens: sin esto el cliente, con el nombre de máquina que declaró, no se ligaría a nadie). al borrar la cuenta, los
// que ya no use nadie se borran. sin fk al cliente: la máquina simulada de desarrollo no tiene uno
export const runnerClient = sqliteTable(
  'runner_client',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.clientId] })],
);

// ---------- revisión semanal ----------
// el objetivo del titular (el lunes lo necesita sin navegador) y sus objetivos propios si los fijó: a mano o al
// confirmar una propuesta del agente. hevy_derived es de los objetivos (una propuesta sobre un bundle con datos de hevy):
// la desconexión los vacía y el objetivo se queda
export const userGoal = sqliteTable('user_goal', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: GOAL_KINDS }).notNull(),
  ratePct: real('rate_pct').notNull(),
  targets: text('targets', { mode: 'json' }).$type<UserTargets>(),
  hevyDerived: hevyDerived(false),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

// las peticiones fijas que el titular pidió a su agente (la revisión de los lunes)
export const agentOptIn = sqliteTable(
  'agent_opt_in',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: AGENT_OPT_IN_KINDS }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind] })],
);

// lo que recibió el agente con get_metrics_bundle: el bundle tras la puerta de hevy, el objetivo y los objetivos propios
// (si la puerta los deja). el lint compara la evaluación con esto, no con un bundle recalculado
export interface WeeklySent {
  bundle: WeekBundle;
  goal: Goal;
  userTargets: UserTargets | null;
}

// la revisión de una semana iso cerrada: una por titular y semana (pedirla otra vez devuelve la misma; una fallida se
// reabre). hevy_derived si el agente recibió algún dato de hevy en su run
export const weeklyEvaluation = sqliteTable(
  'weekly_evaluation',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    weekStart: text('week_start').notNull(),
    trigger: text('trigger', { enum: WEEKLY_TRIGGERS }).notNull(),
    status: text('status', { enum: WEEKLY_STATUSES }).notNull().default('evaluating'),
    // rh_run.id, sin fk como en meal_estimate (el host falso guarda sus runs en memoria)
    runId: integer('run_id'),
    requeued: integer('requeued', { mode: 'boolean' }).notNull().default(false),
    // envíos de submit_evaluation que el lint rechazó
    attempts: integer('attempts').notNull().default(0),
    sent: text('sent', { mode: 'json' }).$type<WeeklySent>(),
    // el hash del bundle que se envió (el suyo, resellado tras nutritionOnly)
    bundleHash: text('bundle_hash'),
    evaluation: text('evaluation', { mode: 'json' }).$type<WeeklyEvaluation>(),
    aiModel: text('ai_model'),
    aiProvider: text('ai_provider'),
    reportedAt: integer('reported_at', { mode: 'timestamp_ms' }),
    hevyDerived: hevyDerived(false),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('uq_weekly_evaluation_week').on(t.userId, t.weekStart), index('idx_weekly_evaluation_user_run').on(t.userId, t.runId)],
);

// lo que propone el agente en una revisión (objetivos; con la puerta de hevy, cambios de rutina): una por evaluación,
// clase y sujeto (el ejercicio de la rutina; vacío en los objetivos). nada cambia hasta que el titular la confirma
export const weeklyProposal = sqliteTable(
  'weekly_proposal',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    evaluationId: integer('evaluation_id')
      .notNull()
      .references(() => weeklyEvaluation.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: WEEKLY_PROPOSAL_KINDS }).notNull(),
    subject: text('subject').notNull().default(''),
    payload: text('payload', { mode: 'json' }).$type<TargetsProposal | RoutineChangeProposal>().notNull(),
    status: text('status', { enum: WEEKLY_PROPOSAL_STATUSES }).notNull().default('proposed'),
    hevyDerived: hevyDerived(false),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('uq_weekly_proposal').on(t.evaluationId, t.kind, t.subject), index('idx_weekly_proposal_user').on(t.userId)],
);

// ---------- evaluación de entrenos (j6b) ----------
// lo que recibió el agente con get_workout_bundle (el bundle del entreno, todo de hevy): el lint compara con esto
export interface WorkoutSent {
  bundle: WorkoutBundle;
}

// la evaluación de un entreno de hevy: una por titular y entreno (pedirla otra vez devuelve la misma; una fallida se
// reabre con el botón). todo sale de hevy: nace hevy_derived y la desconexión, la purga de salud y la de ia la borran
export const workoutEvaluation = sqliteTable(
  'workout_evaluation',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    workoutId: text('workout_id').notNull(),
    trigger: text('trigger', { enum: WEEKLY_TRIGGERS }).notNull(),
    status: text('status', { enum: WEEKLY_STATUSES }).notNull().default('evaluating'),
    // rh_run.id, sin fk como en weekly_evaluation
    runId: integer('run_id'),
    requeued: integer('requeued', { mode: 'boolean' }).notNull().default(false),
    // envíos de submit_workout_evaluation que el lint rechazó
    attempts: integer('attempts').notNull().default(0),
    sent: text('sent', { mode: 'json' }).$type<WorkoutSent>(),
    bundleHash: text('bundle_hash'),
    evaluation: text('evaluation', { mode: 'json' }).$type<WorkoutEvaluation>(),
    aiModel: text('ai_model'),
    aiProvider: text('ai_provider'),
    reportedAt: integer('reported_at', { mode: 'timestamp_ms' }),
    hevyDerived: hevyDerived(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('uq_workout_evaluation_workout').on(t.userId, t.workoutId), index('idx_workout_evaluation_user_run').on(t.userId, t.runId)],
);

// ---------- escritura de rutinas (j6a) ----------
// un cambio propuesto sobre un ejercicio de una rutina de hevy: de la doble progresión (code) o de una propuesta semanal
// confirmada (agent). basis la identifica con la rutina y el ejercicio: el último entreno de la evidencia o la propuesta
// semanal, así regenerar tras cada sync no duplica nada. todo sale de hevy: la desconexión y purge-hevy las borran con
// la respuesta guardada
export const routineProposal = sqliteTable(
  'routine_proposal',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    source: text('source', { enum: ROUTINE_PROPOSAL_SOURCES }).notNull(),
    weeklyProposalId: integer('weekly_proposal_id').references(() => weeklyProposal.id, { onDelete: 'cascade' }),
    routineId: text('routine_id').notNull(),
    routineTitle: text('routine_title'),
    exerciseId: text('exercise_id').notNull(),
    exerciseTitle: text('exercise_title'),
    basis: text('basis').notNull(),
    change: text('change', { mode: 'json' }).$type<RoutineChange>().notNull(),
    before: text('before_state', { mode: 'json' }).$type<RoutineChange>().notNull(),
    evidence: text('evidence', { mode: 'json' }).$type<RoutineEvidence>().notNull(),
    // updated_at de la rutina guardada al proponerla: si en hevy se movió, superseded. null = desconocido (igual)
    baseUpdatedAt: integer('base_updated_at', { mode: 'timestamp_ms' }),
    status: text('status', { enum: ROUTINE_PROPOSAL_STATUSES }).notNull().default('proposed'),
    failure: text('failure', { enum: ROUTINE_FAILURES }),
    // la rutina tal como la devolvió el GET de justo antes del PUT (en cuanto sale uno): lo que restore-routine vuelve a
    // escribir
    hevyBeforeJson: text('hevy_before_json'),
    // la rutina tal como la devolvió el GET que verificó el PUT (aplicada o no)
    hevyResponseJson: text('hevy_response_json'),
    appliedAt: integer('applied_at', { mode: 'timestamp_ms' }),
    hevyDerived: hevyDerived(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('uq_routine_proposal').on(t.userId, t.routineId, t.exerciseId, t.basis), index('idx_routine_proposal_weekly').on(t.weeklyProposalId)],
);

// ---------- runners ----------
// el servidor de autorización del daemon (dcr, consent, tokens; los per-run del mcp incluidos) y las tablas rh_* del kit
// con las columnas de jevi (rh-extend.ts). sueltas para drizzle-kit y los trinquetes; los objetos, para los paquetes
export const oauthTables = defineOAuthTables(() => users.id);
export const { clients: oauthClient, codes: oauthCode, accessTokens: oauthAccessToken, refreshTokens: oauthRefreshToken } = oauthTables;
export const rhTables = defineRunnerHostTables({ userId: () => users.id, extend: RH_EXTEND });
export const { runs: rhRun, runners: rhRunner, questions: rhQuestion, segments: rhSegment, events: rhEvent, messages: rhMessage } = rhTables;

export type User = typeof users.$inferSelect;
export type Consent = typeof consents.$inferSelect;
export type HevyConnection = typeof hevyConnection.$inferSelect;
export type UserFoodRow = typeof userFood.$inferSelect;
export type MealItemRow = typeof mealItem.$inferSelect;
export type RecipeRow = typeof recipe.$inferSelect;
export type RecipeItemRow = typeof recipeItem.$inferSelect;
export type SavedMealRow = typeof savedMeal.$inferSelect;
export type SavedMealItemRow = typeof savedMealItem.$inferSelect;
export type OffProductRow = typeof offProduct.$inferSelect;
export type MealEstimateRow = typeof mealEstimate.$inferSelect;
export type RunnerNoticeRow = typeof runnerNotice.$inferSelect;
export type MealPhotoRow = typeof mealPhoto.$inferSelect;
export type UserGoalRow = typeof userGoal.$inferSelect;
export type WeeklyEvaluationRow = typeof weeklyEvaluation.$inferSelect;
export type WeeklyProposalRow = typeof weeklyProposal.$inferSelect;
export type RoutineProposalRow = typeof routineProposal.$inferSelect;
export type WorkoutEvaluationRow = typeof workoutEvaluation.$inferSelect;
