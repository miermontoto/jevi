// identidad de jevi: login solo con mier id (oidc) y sesiones sobre el servicio compartido de @platform/auth. las del
// escaparate (el titular de DEMO_SUB) tienen su propio servicio: DEMO_SESSION_TTL_MS sin deslizarse y solo con
// DEMO_ENABLED=1. ese sub es de la cuenta sembrada: un login de mier id que lo traiga no entra
import { createSessionService } from '@platform/auth';
import type { PublicUser } from '@jevi/contracts';
import { config } from '../config.js';
import { getDb } from '../db/connection.js';
import { authSession, type User } from '../db/schema.js';
import { sessionAuthTime, sessionCapability } from '../queries/sessions.js';
import { createUser, findUserByOidcSub, getUser, updateUserIdentity } from '../queries/users.js';
import { AUTH_TIME_SKEW_MS, DELETE_REAUTH_MAX_AGE_S, DEMO_SESSION_TTL_MS, DEMO_SUB, MS_PER_S, SESSION_TTL_MS } from '../constants.js';

export const toPublicUser = ({ id, email, name, locale, timezone, units, showcase }: User): PublicUser => ({
  id,
  email,
  name,
  locale,
  timezone,
  units,
  showcase,
});

const resolveUser = (userId: number): PublicUser | null => {
  const user = getUser(userId);
  return user && toPublicUser(user);
};

const sessions = createSessionService<PublicUser, number>({ getDb, table: authSession, ttlMs: SESSION_TTL_MS, sliding: true, resolveUser });
const demoSessions = createSessionService<PublicUser, number>({ getDb, table: authSession, ttlMs: DEMO_SESSION_TTL_MS, resolveUser });

export const { createSession, deleteSession, listSessions, deleteOtherSessions, cleanupExpiredSessions } = sessions;

export type Session = NonNullable<ReturnType<typeof validateSession>>;

// sesión válida más su capacidad: una readonly no escribe y una del escaparate, además, solo lee lo que deja el
// middleware de la demo. la de demostración se valida sin deslizar, nunca pasa de su ttl desde que se creó, venga
// de donde venga su fila, y apagar DEMO_ENABLED corta también las ya abiertas
export function validateSession(token: string) {
  const capability = sessionCapability(token);
  if (!capability) return null;
  const demo = capability.oidcSub === DEMO_SUB;
  if (demo && !config.demoEnabled) return null;
  const session = (demo ? demoSessions : sessions).validateSession(token);
  if (!session || (demo && session.createdAt + DEMO_SESSION_TTL_MS < Date.now())) return null;
  return { ...session, readonly: capability.readonly || demo, demo };
}

/** el token es de una sesión del escaparate, viva o no: hasta su último ms tiene vedado lo mismo */
export const isDemoSession = (token: string): boolean => sessionCapability(token)?.oidcSub === DEMO_SUB;

/** la cuenta que sembró seed-demo: otra con su sub (sin la marca) ni se abre ni se borra al resembrar */
export function findDemoUser(): User | null {
  const user = findUserByOidcSub(DEMO_SUB);
  return user?.showcase ? user : null;
}

/** una sesión de demostración del escaparate (sin user agent: nadie la lista); null sin la cuenta sembrada */
export function createDemoSession() {
  const user = findDemoUser();
  return user && demoSessions.createSession(user.id);
}

// esta sesión del titular trae un login en mier id de hace DELETE_REAUTH_MAX_AGE_S o menos según el reloj del servidor
// (uno del futuro, solo dentro del margen); sin auth_time, nunca
export function recentlyAuthenticated(userId: number, token: string, now = Date.now()): boolean {
  const authTime = sessionAuthTime(userId, token);
  if (!authTime) return false;
  const age = now - authTime.getTime();
  return age >= -AUTH_TIME_SKEW_MS && age <= DELETE_REAUTH_MAX_AGE_S * MS_PER_S;
}

// el sub de mier id es la clave del titular: sin enlace por email (no hay cuentas con contraseña que vincular). el
// correo y el nombre siguen a los de mier id en cada login (rgpd art. 5.1.d: exactos)
export function findOrCreateUserByOidc(claims: { sub: string; email: string | null; name: string | null }): User {
  if (claims.sub === DEMO_SUB) throw new Error('oidc: sub reservado para la cuenta del escaparate');
  const user = findUserByOidcSub(claims.sub);
  if (!user) return createUser(claims);
  return user.email === claims.email && user.name === claims.name ? user : (updateUserIdentity(user.id, claims) ?? user);
}
