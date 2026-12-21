// los textos de la web que el servidor necesita tal cual los ve el titular: los de cada consentimiento, las condiciones
// de uso incluidas (el servidor los sirve y su sha256 es lo que queda en el ledger: un consentimiento prueba qué texto
// se mostró), la frase que confirma el borrado de la cuenta y los nombres de los datos del escaparate. son los mismos
// json de packages/web/messages, empaquetados en el build de la api
import { createHash } from 'node:crypto';
import { CONSENT_VERSIONS, type ConsentTextKind, type ConsentTextResponse, type Locale } from '@jevi/contracts';
import en from '../../web/messages/en.json' with { type: 'json' };
import es from '../../web/messages/es.json' with { type: 'json' };
import legalEn from '../../web/messages/legal/en.json' with { type: 'json' };
import legalEs from '../../web/messages/legal/es.json' with { type: 'json' };

type Catalog = Readonly<Record<string, string>>;
const CATALOGS: Readonly<Record<Locale, Catalog>> = { en: { ...en, ...legalEn }, es: { ...es, ...legalEs } };
const PARAGRAPH_BREAK = '\n\n';
const DELETE_PHRASE_KEY = 'account_delete_phrase';
const SPACES_RE = /\s+/g;

const TERMS_KEY_PREFIX = 'legal_terms_';

// lo que se consiente de cada clase, en orden: las condiciones enteras (cada clave suya del json legal, en su orden:
// una sección nueva cambia el sha256) o su sección de la política, y la declaración
export const CONSENT_TEXT_KEYS: Readonly<Record<ConsentTextKind, readonly string[]>> = {
  terms: [...Object.keys(legalEn).filter((key) => key.startsWith(TERMS_KEY_PREFIX)), 'terms_age_statement'],
  health_data: ['legal_privacy_health_p1', 'legal_privacy_health_p2', 'hevy_consent_statement'],
  ai_processing: ['legal_privacy_ai_p1', 'legal_privacy_ai_p2', 'legal_privacy_ai_p3', 'legal_privacy_ai_p4', 'legal_privacy_ai_p5', 'ai_consent_statement'],
};

/** el texto que se consiente de `kind` en `locale`, con el sha256 de sus párrafos unidos por una línea en blanco */
export function consentText(kind: ConsentTextKind, locale: Locale): ConsentTextResponse {
  const paragraphs = CONSENT_TEXT_KEYS[kind].map((key) => CATALOGS[locale][key]!);
  return { kind, version: CONSENT_VERSIONS[kind], locale, paragraphs, textSha256: createHash('sha256').update(paragraphs.join(PARAGRAPH_BREAK)).digest('hex') };
}

/** un texto del catálogo de la web en `locale` (los nombres de los datos que siembra seed-demo); lanza si no existe */
export function catalogText(locale: Locale, key: string): string {
  const text = CATALOGS[locale][key];
  if (text === undefined) throw new Error(`clave de mensaje inexistente: ${key}`);
  return text;
}

const normalize = (text: string): string => text.normalize('NFKC').trim().replace(SPACES_RE, ' ').toLocaleLowerCase();

/** la frase escrita es la de confirmar el borrado en alguno de los idiomas (sin mayúsculas ni espacios de más) */
export const isDeletePhrase = (phrase: string): boolean => Object.values(CATALOGS).some((catalog) => normalize(catalog[DELETE_PHRASE_KEY]!) === normalize(phrase));
