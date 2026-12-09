// identidad de jevi: login solo con mier id (oidc) y sesiones sobre el servicio compartido de @platform/auth
import { createSessionService } from '@platform/auth';
import type { PublicUser } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { authSession, type User } from '../db/schema.js';
import { isReadonlySession } from '../queries/sessions.js';
import { createUser, findUserByOidcSub, getUser } from '../queries/users.js';
import { SESSION_TTL_MS } from '../constants.js';

export const toPublicUser = ({ id, email, name, locale, timezone, units, showcase }: User): PublicUser => ({
  id,
  email,
  name,
  locale,
  timezone,
  units,
  showcase,
});

const sessions = createSessionService<PublicUser, number>({
  getDb,
  table: authSession,
  ttlMs: SESSION_TTL_MS,
  sliding: true,
  resolveUser: (userId) => {
    const user = getUser(userId);
    return user && toPublicUser(user);
  },
});

export const { createSession, deleteSession, listSessions, deleteOtherSessions, cleanupExpiredSessions } = sessions;

export type Session = NonNullable<ReturnType<typeof validateSession>>;

// sesión válida más su capacidad: una readonly (escaparate) no escribe
export function validateSession(token: string) {
  const session = sessions.validateSession(token);
  return session && { ...session, readonly: isReadonlySession(token) };
}

// el sub de mier id es la clave del titular: sin enlace por email (no hay cuentas con contraseña que vincular)
export const findOrCreateUserByOidc = (claims: { sub: string; email: string | null; name: string | null }): User =>
  findUserByOidcSub(claims.sub) ?? createUser(claims);
