// esquema drizzle de jevi (sqlite). cada tabla de usuario lleva user_id y sus queries filtran por él
// (owner-scope.test.ts). timestamps en ms (timestamp_ms), como la tabla de sesiones de la plataforma.
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { BMR_SEXES, CONSENT_KINDS, DELETION_SCOPES, HEVY_CONNECTION_STATUSES, LOCALES, UNITS, WEIGHT_SOURCES } from '@jevi/contracts';
import { AUDIT_ACTIONS } from '../constants.js';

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

// las columnas canónicas de defineSessionTable (@platform/auth) más readonly: la sesión del escaparate no escribe
export const authSession = sqliteTable(
  'auth_session',
  {
    token: text('token').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    userAgent: text('user_agent'),
    readonly: integer('readonly', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [index('idx_session_expires').on(t.expiresAt), index('idx_session_user').on(t.userId)],
);

// ledger de consentimientos: filas append-only; withdrawn_at cierra la vigencia (retirada o nueva versión).
// como mucho un consentimiento vigente por titular y tipo
export const consents = sqliteTable(
  'consents',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: CONSENT_KINDS }).notNull(),
    version: text('version').notNull(),
    textSha256: text('text_sha256').notNull(),
    grantedAt: integer('granted_at', { mode: 'timestamp_ms' }).notNull(),
    withdrawnAt: integer('withdrawn_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    index('idx_consents_user').on(t.userId, t.kind),
    uniqueIndex('uq_consents_active').on(t.userId, t.kind).where(sql`withdrawn_at is null`),
  ],
);

// acciones de seguridad del titular (sin valores de salud)
export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    action: text('action', { enum: AUDIT_ACTIONS }).notNull(),
    at: integer('at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('idx_audit_user_at').on(t.userId, t.at)],
);

// borrados hechos: sobrevive al titular (sin fk) y se re-aplica tras restaurar un backup
export const deletionLedger = sqliteTable(
  'deletion_ledger',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    subject: text('subject').notNull(),
    scope: text('scope', { enum: DELETION_SCOPES }).notNull(),
    at: integer('at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('idx_deletion_subject').on(t.subject)],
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

export type User = typeof users.$inferSelect;
export type Consent = typeof consents.$inferSelect;
export type HevyConnection = typeof hevyConnection.$inferSelect;
