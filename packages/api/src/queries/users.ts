// titulares: cada lectura o escritura va por su id, salvo la resolución del login (sub de mier id) y el alta
import { eq } from 'drizzle-orm';
import type { BodyProfile, DeletionScope, PrefsPatch } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { authSession, deletionLedger, users, type User } from '../db/schema.js';
import { DELETION_SUBJECT_USER_PREFIX } from '../constants.js';

const ACCOUNT_SCOPE: DeletionScope = 'account';

export const getUser = (userId: number): User | null =>
  getDb().select().from(users).where(eq(users.id, userId)).get() ?? null;

export const findUserByOidcSub = (sub: string): User | null =>
  getDb().select().from(users).where(eq(users.oidcSub, sub)).get() ?? null;

export const createUser = ({ sub, email, name }: { sub: string; email: string | null; name: string | null }): User =>
  getDb().insert(users).values({ oidcSub: sub, email, name, createdAt: new Date() }).returning().get();

// la cuenta sintética del escaparate (seed-demo): sus datos son de demostración
export const markShowcaseUser = (userId: number): void => {
  getDb().update(users).set({ showcase: true }).where(eq(users.id, userId)).run();
};

// el correo y el nombre que da mier id en cada login
export const updateUserIdentity = (userId: number, { email, name }: { email: string | null; name: string | null }): User | null =>
  getDb().update(users).set({ email, name }).where(eq(users.id, userId)).returning().get() ?? null;

export const updateUserPrefs = (userId: number, prefs: PrefsPatch): User | null =>
  getDb().update(users).set(prefs).where(eq(users.id, userId)).returning().get() ?? null;

// sexo, año de nacimiento y altura: el prior del tdee (mifflin–st jeor)
export const getBodyProfile = (userId: number): BodyProfile | null =>
  getDb().select({ sex: users.bmrSex, birthYear: users.birthYear, heightCm: users.heightCm }).from(users).where(eq(users.id, userId)).get() ?? null;

export const updateBodyProfile = (userId: number, { sex, birthYear, heightCm }: BodyProfile): void => {
  getDb().update(users).set({ bmrSex: sex, birthYear, heightCm }).where(eq(users.id, userId)).run();
};

/** el final del borrado de la cuenta: sus sesiones y su fila (el resto de sus tablas cae en cascada) y su apunte en el
 *  ledger de borrados con `at`; false si no existía */
export const deleteUserAccount = (userId: number, at = new Date()): boolean =>
  getDb().transaction((tx) => {
    tx.delete(authSession).where(eq(authSession.userId, userId)).run();
    const deleted = tx.delete(users).where(eq(users.id, userId)).run().changes > 0;
    tx.insert(deletionLedger).values({ subject: `${DELETION_SUBJECT_USER_PREFIX}${userId}`, scope: ACCOUNT_SCOPE, at }).onConflictDoNothing().run();
    return deleted;
  });
