// los textos de la web que el servidor necesita tal cual los ve el titular: los de cada consentimiento (el servidor los
// sirve y su sha256 es lo que queda en el ledger: un consentimiento prueba qué texto se mostró) y la frase que confirma
// el borrado de la cuenta. son los mismos json de packages/web/messages, empaquetados en el build de la api
import { createHash } from 'node:crypto';
import { CONSENT_VERSION, type ConsentTextKind, type ConsentTextResponse, type Locale } from '@jevi/contracts';
import en from '../../web/messages/en.json' with { type: 'json' };
import es from '../../web/messages/es.json' with { type: 'json' };
import legalEn from '../../web/messages/legal/en.json' with { type: 'json' };
import legalEs from '../../web/messages/legal/es.json' with { type: 'json' };

type Catalog = Readonly<Record<string, string>>;
const CATALOGS: Readonly<Record<Locale, Catalog>> = { en: { ...en, ...legalEn }, es: { ...es, ...legalEs } };
const PARAGRAPH_BREAK = '\n\n';
const DELETE_PHRASE_KEY = 'account_delete_phrase';
const SPACES_RE = /\s+/g;

// lo que se consiente de cada clase, en orden: su sección de la política y la declaración
const CONSENT_TEXT_KEYS: Readonly<Record<ConsentTextKind, readonly string[]>> = {
  health_data: ['legal_privacy_health_p1', 'legal_privacy_health_p2', 'hevy_consent_statement'],
  ai_processing: ['legal_privacy_ai_p1', 'legal_privacy_ai_p2', 'legal_privacy_ai_p3', 'legal_privacy_ai_p4', 'ai_consent_statement'],
};

/** el texto que se consiente de `kind` en `locale`, con el sha256 de sus párrafos unidos por una línea en blanco */
export function consentText(kind: ConsentTextKind, locale: Locale): ConsentTextResponse {
  const paragraphs = CONSENT_TEXT_KEYS[kind].map((key) => CATALOGS[locale][key]!);
  return { kind, version: CONSENT_VERSION, locale, paragraphs, textSha256: createHash('sha256').update(paragraphs.join(PARAGRAPH_BREAK)).digest('hex') };
}

const normalize = (text: string): string => text.normalize('NFKC').trim().replace(SPACES_RE, ' ').toLocaleLowerCase();

/** la frase escrita es la de confirmar el borrado en alguno de los idiomas (sin mayúsculas ni espacios de más) */
export const isDeletePhrase = (phrase: string): boolean => Object.values(CATALOGS).some((catalog) => normalize(catalog[DELETE_PHRASE_KEY]!) === normalize(phrase));
