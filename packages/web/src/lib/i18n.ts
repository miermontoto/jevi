// glue entre el runtime de paraglide de esta app y el helper de la plataforma (@platform/ui/i18n): el cambio de
// idioma se persiste en la cuenta. los componentes traducen con m.*() de $lib/paraglide/messages
import * as runtime from '$lib/paraglide/runtime';
import { createI18n } from '@platform/ui/i18n';
import type { Locale, MeResponse, PrefsPatch } from '@jevi/contracts';
import { api } from '$lib/api';

const i18n = createI18n(runtime, { persist: (locale) => api.updatePrefs({ locale: locale as Locale }) });

export const { locales, switchLanguage } = i18n;
export const getLocale = (): Locale => runtime.getLocale();

// siembra el arranque: aplica el idioma guardado y, lo que la cuenta nunca eligió (null), lo guarda con lo que ya
// usa este cliente (idioma de la ui, zona del navegador). una vez: el siguiente arranque ya lo trae
export function seedPrefs({ user, readonly }: MeResponse): void {
  i18n.seedLocaleFromServer(user.locale);
  if (readonly) return;
  const prefs: PrefsPatch = {
    ...(user.locale === null ? { locale: getLocale() } : {}),
    ...(user.timezone === null ? { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } : {}),
  };
  if (Object.keys(prefs).length === 0) return;
  api.updatePrefs(prefs).catch((err: unknown) => console.error('[prefs] no se pudieron guardar idioma y zona:', err));
}
