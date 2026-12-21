// capacidad de una sesión (el ciclo de vida lo lleva @platform/auth) y su auth_time de mier id
import { and, eq } from 'drizzle-orm';
import { getDb } from '../db/connection.js';
import { authSession } from '../db/schema.js';

export const isReadonlySession = (token: string): boolean =>
  getDb().select({ readonly: authSession.readonly }).from(authSession).where(eq(authSession.token, token)).get()?.readonly ?? false;

// null: sin login de mier id en ella, o la sesión no es del titular
export const sessionAuthTime = (userId: number, token: string): Date | null =>
  getDb()
    .select({ authTime: authSession.authTime })
    .from(authSession)
    .where(and(eq(authSession.userId, userId), eq(authSession.token, token)))
    .get()?.authTime ?? null;

export const setSessionAuthTime = (userId: number, token: string, authTime: Date | null): void => {
  getDb()
    .update(authSession)
    .set({ authTime })
    .where(and(eq(authSession.userId, userId), eq(authSession.token, token)))
    .run();
};
