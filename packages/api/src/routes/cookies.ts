// cookies de la sesión: __Host- exige secure, path / y sin domain (hono lo valida al serializar). lax y no strict:
// el callback oauth de hevy es una navegación cross-site que necesita la sesión para atar su state
import type { Context } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { SESSION_COOKIE } from '../constants.js';

export const HOST_COOKIE = { path: '/', secure: true, httpOnly: true, sameSite: 'Lax' } as const;

export const setSessionCookie = (c: Context, token: string, expiresAtMs: number): void =>
  setCookie(c, SESSION_COOKIE, token, { ...HOST_COOKIE, expires: new Date(expiresAtMs) });

export const clearSessionCookie = (c: Context): void => {
  deleteCookie(c, SESSION_COOKIE, HOST_COOKIE);
};
