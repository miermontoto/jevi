// capacidad de una sesión (el ciclo de vida lo lleva @platform/auth)
import { eq } from 'drizzle-orm';
import { getDb } from '../db/connection.js';
import { authSession } from '../db/schema.js';

export const isReadonlySession = (token: string): boolean =>
  getDb().select({ readonly: authSession.readonly }).from(authSession).where(eq(authSession.token, token)).get()?.readonly ?? false;
