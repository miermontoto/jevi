// vite sobre el preset de @platform/config: proxy de /api a la api local, paraglide (es/en) y pwa con sw generado.
// el manifest toma nombre y descripción del catálogo base de mensajes: ningún texto visible fuera de messages/
import { createPwaOptions, createWebConfig } from '@platform/config/vite';
import en from './messages/en.json' with { type: 'json' };

const THEME_COLOR = '#0f1412';
const SPA_FALLBACK = '200.html';

export default createWebConfig({
  proxy: ['/api'],
  i18n: true,
  pwa: {
    ...createPwaOptions({
      name: en.app_name,
      shortName: en.app_name,
      description: en.app_description,
      themeColor: THEME_COLOR,
      icons: [{ src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    }),
    // el navigateFallback del preset apunta a 200.html, que adapter-static escribe fuera de lo que precachea el
    // plugin: sin esto el sw falla al instalarse (non-precached-url). spa lo añade con la revisión de version.json
    kit: { adapterFallback: SPA_FALLBACK, spa: true },
    // el registro lo hace el layout raíz (kit no pasa su html por el plugin)
    injectRegister: false,
  },
});
