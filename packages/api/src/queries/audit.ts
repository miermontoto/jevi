import { and, count, eq, gte } from 'drizzle-orm';
import { getDb } from '../db/connection.js';
import { auditLog } from '../db/schema.js';
import type { AuditAction, AuditCounts } from '../constants.js';

export const recordAudit = (userId: number, action: AuditAction, counts?: AuditCounts): void => {
  getDb().insert(auditLog).values({ userId, action, counts, at: new Date() }).run();
};

// las acciones de un titular desde `since` (el cupo de estimaciones: el audit no lo borra ninguna purga)
export const countAuditSince = (userId: number, action: AuditAction, since: Date): number =>
  getDb()
    .select({ n: count() })
    .from(auditLog)
    .where(and(eq(auditLog.userId, userId), eq(auditLog.action, action), gte(auditLog.at, since)))
    .get()?.n ?? 0;
