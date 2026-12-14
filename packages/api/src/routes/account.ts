// cuenta del titular detrás del gate: perfil y preferencias (/api/me), sus sesiones de login (/api/sessions) y sus
// consentimientos (/api/consents)
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { z } from 'zod';
import { toSessionInfos } from '@platform/auth';
import { CONSENT_KINDS, CONSENT_VERSION, LOCALES, SHA256_HEX_LENGTH, UNITS, type MeResponse, type SessionsResponse } from '@jevi/contracts';
import { recordAudit } from '../queries/audit.js';
import { grantConsent } from '../queries/consents.js';
import { withdrawUserConsent } from '../services/consents.js';
import { updateUserPrefs } from '../queries/users.js';
import { deleteOtherSessions, listSessions, toPublicUser } from '../services/auth.js';
import { API_ERRORS, HTTP_STATUS, SESSION_COOKIE } from '../constants.js';
import type { AppEnv } from '../app-env.js';

// zona iana que entiende Intl (incluye alias como Asia/Calcutta, que supportedValuesOf no lista)
function isTimeZone(timeZone: string): boolean {
  try {
    return Boolean(new Intl.DateTimeFormat(undefined, { timeZone }));
  } catch {
    return false;
  }
}

const prefsSchema = z
  .object({
    locale: z.enum(LOCALES).optional(),
    timezone: z.string().refine(isTimeZone).optional(),
    units: z.enum(UNITS).optional(),
  })
  .strict()
  .refine((prefs) => Object.keys(prefs).length > 0);

// el titular consiente la versión vigente del texto que vio (su sha256, en su idioma)
const consentSchema = z
  .object({
    kind: z.enum(CONSENT_KINDS),
    version: z.literal(CONSENT_VERSION),
    textSha256: z.string().regex(new RegExp(`^[0-9a-f]{${SHA256_HEX_LENGTH}}$`)),
  })
  .strict();
const withdrawSchema = z.object({ kind: z.enum(CONSENT_KINDS) }).strict();

const account = new Hono<AppEnv>();

account.get('/me', (c) => c.json<MeResponse>({ user: c.get('user'), readonly: c.get('readonly') }));

account.patch('/me', async (c) => {
  const parsed = prefsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
  const user = updateUserPrefs(c.get('user').id, parsed.data);
  if (!user) return c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
  return c.json<MeResponse>({ user: toPublicUser(user), readonly: c.get('readonly') });
});

account.get('/sessions', (c) =>
  c.json<SessionsResponse>({
    sessions: toSessionInfos(listSessions(c.get('user').id), getCookie(c, SESSION_COOKIE) ?? ''),
  }),
);

account.post('/sessions/logout-others', (c) => {
  const userId = c.get('user').id;
  const deleted = deleteOtherSessions(userId, getCookie(c, SESSION_COOKIE) ?? '');
  recordAudit(userId, 'sessions.logout_others');
  return c.json({ deleted });
});

account.post('/consents', async (c) => {
  const parsed = consentSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
  grantConsent(c.get('user').id, parsed.data);
  return c.body(null, HTTP_STATUS.noContent);
});

// retirar el de datos de salud desconecta hevy y purga lo derivado y lo registrado de comida y peso en la misma
// transacción; el de ia purga lo que dejaron los agentes. los dos cancelan los runs vivos del titular
account.post('/consents/withdraw', async (c) => {
  const parsed = withdrawSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
  await withdrawUserConsent(c.get('user').id, parsed.data.kind);
  return c.body(null, HTTP_STATUS.noContent);
});

export default account;
