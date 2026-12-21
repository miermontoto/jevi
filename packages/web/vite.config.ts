// vite sobre el preset de @platform/config: proxy de /api a la api local, paraglide (es/en) y pwa con sw generado.
// el manifest toma nombre y descripción del catálogo base de mensajes: ningún texto visible fuera de messages/
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { createPwaOptions, createWebConfig } from '@platform/config/vite';
import en from './messages/en.json' with { type: 'json' };

const THEME_COLOR = '#0f1412';
const SPA_FALLBACK = '200.html';
// navegaciones que responde el servidor, no la spa: el sw no les da 200.html. /oauth/authorize lo abre el daemon en el
// navegador al vincular un runner
const SW_NETWORK_ONLY = ['/api/', '/auth/', '/oauth/'];
const WORKSPACE_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const FOOD_SOURCES = new URL('../foods/sources.json', import.meta.url);
const LICENCES_MODULE = 'virtual:licences';
const LICENCES_ID = `\0${LICENCES_MODULE}`;
const PNPM_LICENCES = ['licenses', 'list', '--prod', '--json', '--recursive'];
const LICENCES_MAX_BYTES = 16 * 1024 * 1024;

// /licences al compilar: las dependencias de producción del workspace (pnpm licenses, sin rutas locales) y los
// datasets de foods.sqlite (su sources.json), sin mantener a mano ninguna lista
const licences = (): Plugin => ({
  name: 'jevi-licences',
  resolveId: (id) => (id === LICENCES_MODULE ? LICENCES_ID : undefined),
  load(moduleId) {
    if (moduleId !== LICENCES_ID) return undefined;
    const byLicence = JSON.parse(execFileSync('pnpm', PNPM_LICENCES, { cwd: WORKSPACE_ROOT, encoding: 'utf8', maxBuffer: LICENCES_MAX_BYTES })) as Record<string, { name: string; versions: string[] }[]>;
    const packages = Object.entries(byLicence)
      .flatMap(([license, list]) => list.map(({ name, versions }) => ({ name, versions, license })))
      .sort((a, b) => a.name.localeCompare(b.name));
    const { sources } = JSON.parse(readFileSync(FOOD_SOURCES, 'utf8')) as { sources: Record<string, unknown>[] };
    const datasets = sources.map(({ id, name, publisher, homepage, licenceUrl, citation }) => ({ id, name, publisher, homepage, licenceUrl, citation }));
    return `export const packages = ${JSON.stringify(packages)};\nexport const datasets = ${JSON.stringify(datasets)};`;
  },
});

export default createWebConfig({
  proxy: ['/api'],
  i18n: true,
  plugins: [licences()],
  pwa: {
    ...createPwaOptions({
      name: en.app_name,
      shortName: en.app_name,
      description: en.app_description,
      themeColor: THEME_COLOR,
      icons: [{ src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      networkOnly: SW_NETWORK_ONLY,
    }),
    // el navigateFallback del preset apunta a 200.html, que adapter-static escribe fuera de lo que precachea el
    // plugin: sin esto el sw falla al instalarse (non-precached-url). spa lo añade con la revisión de version.json
    kit: { adapterFallback: SPA_FALLBACK, spa: true },
    // el registro lo hace el layout raíz (kit no pasa su html por el plugin)
    injectRegister: false,
  },
});
