// capacidad de una sesión (el ciclo de vida lo lleva @platform/auth): si es de solo lectura y el sub de su titular (el
// del escaparate la hace de demostración), con su caducidad; y su auth_time de mier id
import { and, eq } from 'drizzle-orm';
import { getDb } from '../db/connection.js';
import { authSession, users } from '../db/schema.js';

export interface SessionCapability {
  readonly: boolean;
  oidcSub: string;
  expiresAt: Date;
}

export const sessionCapability = (token: string): SessionCapability | null =>
  getDb()
    .select({ readonly: authSession.readonly, oidcSub: users.oidcSub, expiresAt: authSession.expiresAt })
    .from(authSession)
    .innerJoin(users, eq(users.id, authSession.userId))
    .where(eq(authSession.token, token))
    .get() ?? null;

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
