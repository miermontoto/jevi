import { getDb } from '../db/connection.js';
import { auditLog } from '../db/schema.js';
import type { AuditAction } from '../constants.js';

export const recordAudit = (userId: number, action: AuditAction): void => {
  getDb().insert(auditLog).values({ userId, action, at: new Date() }).run();
};
