import type { Locale } from '@jevi/contracts';
export const CONTACT_EMAIL = 'support@mier.info';
// fecha de los borradores legales (DocPage la muestra como última actualización)
export const LEGAL_UPDATED = '2026-12-09';
export const MIER_ID = 'mier id';
// lo que /licences enlaza (los datasets de foods traen sus urls en su sources.json)
export const OFF_SITE_URL = 'https://world.openfoodfacts.org/';
export const ODBL_URL = 'https://opendatacommons.org/licenses/odbl/1-0/';
export const JEVI_LICENCE_URL = 'https://polyformproject.org/licenses/noncommercial/1.0.0/';
// apoyo con la alimentación y la imagen corporal: en español, adaner (asociación española de tca); en inglés, el
// directorio de líneas de ayuda por país de throughline
export const WELLBEING_URL: Readonly<Record<Locale, string>> = { es: 'https://www.adaner.org/', en: 'https://findahelpline.com/topics/eating-body-image' };
// días completos de una semana por debajo del suelo de energía que cambian el aviso de bienestar a su variante amable
export const LOW_INTAKE_DAYS = 3;
export const HTTP_UNAUTHORIZED = 401;
export const HTTP_NOT_FOUND = 404;
export const HTTP_TEMPORARY_REDIRECT = 307;
