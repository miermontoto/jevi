// titulares: cada lectura o escritura va por su id, salvo la resolución del login (sub de mier id) y el alta
import { eq } from 'drizzle-orm';
import type { BodyProfile, PrefsPatch } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { users, type User } from '../db/schema.js';

export const getUser = (userId: number): User | null =>
  getDb().select().from(users).where(eq(users.id, userId)).get() ?? null;

export const findUserByOidcSub = (sub: string): User | null =>
  getDb().select().from(users).where(eq(users.oidcSub, sub)).get() ?? null;

export const createUser = ({ sub, email, name }: { sub: string; email: string | null; name: string | null }): User =>
  getDb().insert(users).values({ oidcSub: sub, email, name, createdAt: new Date() }).returning().get();

export const updateUserPrefs = (userId: number, prefs: PrefsPatch): User | null =>
  getDb().update(users).set(prefs).where(eq(users.id, userId)).returning().get() ?? null;

// sexo, año de nacimiento y altura: el prior del tdee (mifflin–st jeor)
export const getBodyProfile = (userId: number): BodyProfile | null =>
  getDb().select({ sex: users.bmrSex, birthYear: users.birthYear, heightCm: users.heightCm }).from(users).where(eq(users.id, userId)).get() ?? null;

export const updateBodyProfile = (userId: number, { sex, birthYear, heightCm }: BodyProfile): void => {
  getDb().update(users).set({ bmrSex: sex, birthYear, heightCm }).where(eq(users.id, userId)).run();
};
