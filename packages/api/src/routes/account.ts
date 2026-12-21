// cuenta del titular detrás del gate: perfil y preferencias (/api/me), sus sesiones de login (/api/sessions), sus
// consentimientos (/api/consents, con el texto que se consiente servido aquí) y la cuenta entera (/api/account: la
// exportación y el borrado). ninguna pide el consentimiento de salud: acceder a lo suyo y borrarlo no dependen de él
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { z } from 'zod';
import { toSessionInfos } from '@platform/auth';
import { createLogger } from '@platform/observability';
import {
  CONSENT_KINDS,
  CONSENT_TEXT_KINDS,
  CONSENT_VERSIONS,
  LOCALES,
  SHA256_HEX_LENGTH,
  TERMS_CONSENT,
  UNITS,
  type AccountDeleteStatus,
  type ConsentTextResponse,
  type MeResponse,
  type SessionsResponse,
  type TermsStatus,
} from '@jevi/contracts';
import { recordAudit } from '../queries/audit.js';
import { activeConsentVersion, grantConsent, hasActiveConsent } from '../queries/consents.js';
import { withdrawUserConsent } from '../services/consents.js';
import { updateUserPrefs } from '../queries/users.js';
import { deleteAccount, exportAccount } from '../services/account.js';
import { deleteOtherSessions, listSessions, recentlyAuthenticated, toPublicUser } from '../services/auth.js';
import { consentText, isDeletePhrase } from '../messages.js';
import { WindowLimiter } from '../rate-limit.js';
import { pullStream } from '../streaming.js';
import { clearSessionCookie } from './cookies.js';
import { requireSameOrigin } from './guards.js';
import { ACCOUNT_EXPORT_FILE_PREFIX, ACCOUNT_EXPORT_LIMIT, API_ERRORS, HTTP_STATUS, SESSION_COOKIE } from '../constants.js';
import type { AppEnv } from '../app-env.js';

const log = createLogger('account');
const exportLimiter = new WindowLimiter(ACCOUNT_EXPORT_LIMIT.max, ACCOUNT_EXPORT_LIMIT.windowMs);
const EXPORT_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } as const;
const ISO_DATE_LENGTH = 10;
const DELETE_PHRASE_MAX = 200;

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

// el titular consiente la versión vigente (la de su clase, leída en cada petición) del texto que se le sirvió en su
// idioma (su sha256 vuelve como prueba); los términos, con la casilla de la edad mínima
const consentSchema = z
  .object({
    kind: z.enum(CONSENT_TEXT_KINDS),
    version: z.string(),
    locale: z.enum(LOCALES),
    textSha256: z.string().regex(new RegExp(`^[0-9a-f]{${SHA256_HEX_LENGTH}}$`)),
    ageConfirmed: z.literal(true).optional(),
  })
  .strict()
  .refine((consent) => consent.version === CONSENT_VERSIONS[consent.kind] && (consent.kind !== TERMS_CONSENT || consent.ageConfirmed === true));
const consentTextSchema = z.object({ kind: z.enum(CONSENT_TEXT_KINDS), locale: z.enum(LOCALES) }).strict();
const withdrawSchema = z.object({ kind: z.enum(CONSENT_KINDS) }).strict();
const deleteSchema = z.object({ phrase: z.string().max(DELETE_PHRASE_MAX) }).strict();

const account = new Hono<AppEnv>();

// los términos vigentes aceptados, nunca aceptados o aceptados en otra versión (la web pide aceptarlos)
function termsStatus(userId: number): TermsStatus {
  const version = activeConsentVersion(userId, TERMS_CONSENT);
  return version === CONSENT_VERSIONS[TERMS_CONSENT] ? 'accepted' : version === null ? 'new' : 'changed';
}

account.get('/me', (c) => c.json<MeResponse>({ user: c.get('user'), readonly: c.get('readonly'), demo: c.get('demo'), termsStatus: termsStatus(c.get('user').id) }));

account.patch('/me', async (c) => {
  const parsed = prefsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
  const user = updateUserPrefs(c.get('user').id, parsed.data);
  if (!user) return c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
  return c.json<MeResponse>({ user: toPublicUser(user), readonly: c.get('readonly'), demo: c.get('demo'), termsStatus: termsStatus(user.id) });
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

account.get('/consents/text', (c) => {
  const parsed = consentTextSchema.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
  return c.json<ConsentTextResponse>(consentText(parsed.data.kind, parsed.data.locale));
});

// el sha256 que queda es el que calcula el servidor del texto vigente; uno distinto es un texto que ya cambió. salud e
// ia, solo tras los términos
account.post('/consents', async (c) => {
  const parsed = consentSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
  const { kind, version, locale, textSha256 } = parsed.data;
  const userId = c.get('user').id;
  if (kind !== TERMS_CONSENT && !hasActiveConsent(userId, TERMS_CONSENT)) return c.json({ error: API_ERRORS.terms }, HTTP_STATUS.forbidden);
  const served = consentText(kind, locale);
  if (served.textSha256 !== textSha256) return c.json({ error: API_ERRORS.consentTextChanged }, HTTP_STATUS.conflict);
  grantConsent(userId, { kind, version, locale, textSha256: served.textSha256 });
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

// todo lo suyo en un json que se escribe por páginas según las pide el cliente (si se va, no se lee más; si una
// página falla, la transferencia se corta); solo desde la propia app y nunca con una sesión de solo lectura (el
// escaparate)
account.get('/account/export', requireSameOrigin, (c) => {
  if (c.get('readonly')) return c.json({ error: API_ERRORS.readonly }, HTTP_STATUS.forbidden);
  const userId = c.get('user').id;
  if (!exportLimiter.take(String(userId))) return c.json({ error: API_ERRORS.rateLimited }, HTTP_STATUS.tooManyRequests);
  const now = new Date();
  Object.entries(EXPORT_HEADERS).forEach(([name, value]) => c.header(name, value));
  c.header('content-disposition', `attachment; filename="${ACCOUNT_EXPORT_FILE_PREFIX}${now.toISOString().slice(0, ISO_DATE_LENGTH)}.json"`);
  // solo el tipo y el código: el mensaje de drizzle lleva los parámetros y el de JSON.parse, el json guardado
  return c.body(pullStream(exportAccount(userId, now), (err) => log.error(`exportación cortada: ${err.name} ${(err.cause as { code?: string } | undefined)?.code ?? ''}`)));
});

// si borrar ahora pide antes el step-up: la web enseña primero «confirma tu identidad» y luego la frase
account.get('/account/delete', (c) =>
  c.json<AccountDeleteStatus>({ reauthRequired: !recentlyAuthenticated(c.get('user').id, getCookie(c, SESSION_COOKIE) ?? '') }),
);

// confirmación: un login reciente en mier id en esta sesión (si no, 403 reauth_required y la web arranca el step-up) y
// la frase escrita (la sesión ya es de escritura y del mismo origen). sale sin sesión. el cli del operador va directo a
// deleteAccount
account.post('/account/delete', async (c) => {
  if (!recentlyAuthenticated(c.get('user').id, getCookie(c, SESSION_COOKIE) ?? '')) return c.json({ error: API_ERRORS.reauthRequired }, HTTP_STATUS.forbidden);
  const parsed = deleteSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
  if (!isDeletePhrase(parsed.data.phrase)) return c.json({ error: API_ERRORS.confirmation }, HTTP_STATUS.badRequest);
  await deleteAccount(c.get('user').id);
  clearSessionCookie(c);
  return c.body(null, HTTP_STATUS.noContent);
});

export default account;
