// entorno de los tests de hevy: db temporal, app oauth y secret box de prueba, hevy falso, y atajos para crear un
// titular con sesión, consentir y enlazarlo a una cuenta falsa por el flujo oauth de verdad
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { CONSENT_VERSIONS, HEALTH_DATA_CONSENT, TERMS_CONSENT, type ConsentRequest, type ConsentTextKind, type Locale } from '@jevi/contracts';
import { closeDb, getDb } from '../db/connection.js';
import { grantConsent } from '../queries/consents.js';
import { setSessionAuthTime } from '../queries/sessions.js';
import { createSession, findOrCreateUserByOidc } from '../services/auth.js';
import { consentText } from '../messages.js';
import { installFakeHevy } from './fake-hevy.js';

export const TEST_ORIGIN = 'https://jevi.test';
export const TEST_CLIENT = { id: 'jevi-client', secret: 'jevi-secret' };
const KEY_BYTES = 32;

export function hevyTestEnv(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  Object.assign(process.env, {
    DATABASE_PATH: join(dir, 'jevi.db'),
    PUBLIC_BASE_URL: TEST_ORIGIN,
    HEVY_CLIENT_ID: TEST_CLIENT.id,
    HEVY_CLIENT_SECRET: TEST_CLIENT.secret,
    SECRET_BOX_KEYS: `k1:${randomBytes(KEY_BYTES).toString('base64')}`,
    SECRET_BOX_CURRENT_KID: 'k1',
  });
  const fake = installFakeHevy();
  return {
    fake,
    cleanup: () => {
      fake.restore();
      closeDb();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** titular nuevo con sesión de un login de ahora en mier id (borrar la cuenta no pide el step-up); con `terms`, los
 *  términos ya aceptados, y con `consent`, el de datos de salud concedido */
export function testUser(sub: string, { consent = true, terms = true } = {}) {
  const user = findOrCreateUserByOidc({ sub, email: null, name: sub });
  if (terms) grantConsent(user.id, { kind: TERMS_CONSENT, version: CONSENT_VERSIONS[TERMS_CONSENT], textSha256: 'a'.repeat(64) });
  if (consent) grantConsent(user.id, { kind: HEALTH_DATA_CONSENT, version: CONSENT_VERSIONS[HEALTH_DATA_CONSENT], textSha256: 'a'.repeat(64) });
  const { token } = createSession(user.id);
  setSessionAuthTime(user.id, token, new Date());
  return { userId: user.id, token };
}

/** el cuerpo de POST /api/consents tal como lo manda la web: el sha256 del texto que sirvió el servidor (y, los
 *  términos, la casilla de la edad) */
export const consentRequest = (kind: ConsentTextKind, locale: Locale = 'en'): ConsentRequest => ({
  kind,
  version: CONSENT_VERSIONS[kind],
  locale,
  textSha256: consentText(kind, locale).textSha256,
  ...(kind === TERMS_CONSENT ? { ageConfirmed: true as const } : {}),
});

/** filas con hevy_derived = 1 por tabla (de un titular, o de todos): toda tabla con la columna cuenta */
export function hevyDerivedCounts(userId?: number): Record<string, number> {
  const db = getDb();
  const tables = db
    .all<{ name: string }>(sql`select name from sqlite_master where type = 'table'`)
    .map(({ name }) => name)
    .filter((name) => db.all<{ name: string }>(sql`select name from pragma_table_info(${name})`).some((column) => column.name === 'hevy_derived'));
  const owner = userId === undefined ? sql`` : sql` and user_id = ${userId}`;
  return Object.fromEntries(tables.map((name) => [name, db.get<{ n: number }>(sql`select count(*) as n from ${sql.identifier(name)} where hevy_derived = 1${owner}`)!.n]));
}

export const totalOf = (counts: Record<string, number>): number => Object.values(counts).reduce((a, b) => a + b, 0);
