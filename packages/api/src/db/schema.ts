// esquema drizzle de jevi (sqlite). cada tabla de usuario lleva user_id y sus queries filtran por él
// (owner-scope.test.ts). timestamps en ms (timestamp_ms), como la tabla de sesiones de la plataforma.
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { BMR_SEXES, CONSENT_KINDS, DELETION_SCOPES, LOCALES, UNITS } from '@jevi/contracts';
import { AUDIT_ACTIONS } from '../constants.js';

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

export type User = typeof users.$inferSelect;
export type Consent = typeof consents.$inferSelect;
