import { getDb } from '../db/connection.js';
import { auditLog } from '../db/schema.js';
import type { AuditAction, AuditCounts } from '../constants.js';

export const recordAudit = (userId: number, action: AuditAction, counts?: AuditCounts): void => {
  getDb().insert(auditLog).values({ userId, action, counts, at: new Date() }).run();
};
