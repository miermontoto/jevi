// ledger de consentimientos (rgpd art. 9): conceder cierra el vigente del mismo tipo y abre uno nuevo
import { and, desc, eq, isNull } from 'drizzle-orm';
import { CONSENT_VERSIONS, TERMS_CONSENT, type ConsentKind, type Locale } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import { consents, type Consent } from '../db/schema.js';

// textSha256: el del texto que sirvió el servidor en `locale` (messages.ts)
export interface ConsentGrant {
  kind: ConsentKind;
  version: string;
  textSha256: string;
  locale?: Locale;
}

export const listConsents = (userId: number): Consent[] =>
  getDb().select().from(consents).where(eq(consents.userId, userId)).orderBy(desc(consents.grantedAt), desc(consents.id)).all();

export const grantConsent = (userId: number, grant: ConsentGrant): Consent =>
  getDb().transaction((tx) => {
    const now = new Date();
    tx.update(consents)
      .set({ withdrawnAt: now })
      .where(and(eq(consents.userId, userId), eq(consents.kind, grant.kind), isNull(consents.withdrawnAt)))
      .run();
    return tx.insert(consents).values({ userId, ...grant, grantedAt: now }).returning().get();
  });

// número de consentimientos cerrados (0 si no había uno vigente); `at`, el instante de una retirada que se re-aplica
export const withdrawConsent = (userId: number, kind: ConsentKind, at = new Date()): number =>
  getDb()
    .update(consents)
    .set({ withdrawnAt: at })
    .where(and(eq(consents.userId, userId), eq(consents.kind, kind), isNull(consents.withdrawnAt)))
    .run().changes;

// la versión del consentimiento vigente de `kind`, null sin ninguno (una que no es la de CONSENT_VERSIONS ya no cuenta)
export const activeConsentVersion = (userId: number, kind: ConsentKind): string | null =>
  getDb()
    .select({ version: consents.version })
    .from(consents)
    .where(and(eq(consents.userId, userId), eq(consents.kind, kind), isNull(consents.withdrawnAt)))
    .get()?.version ?? null;

// vigente y de la versión actual del texto de su clase: uno de una versión anterior ya no cuenta
export const hasActiveConsent = (userId: number, kind: ConsentKind): boolean =>
  getDb()
    .select({ id: consents.id })
    .from(consents)
    .where(and(eq(consents.userId, userId), eq(consents.kind, kind), eq(consents.version, CONSENT_VERSIONS[kind]), isNull(consents.withdrawnAt)))
    .get() !== undefined;

// lo que permite tratar datos de `kind` (sincronizar, programar, reclamar, conectar, vincular): los términos vigentes y
// ese consentimiento. hasActiveConsent a secas solo dice si está dado (la tarjeta que lo retira)
export const consentInForce = (userId: number, kind: ConsentKind): boolean => hasActiveConsent(userId, TERMS_CONSENT) && hasActiveConsent(userId, kind);
