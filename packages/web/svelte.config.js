// adapter-static: spa servida por la api (hono, mountSpa) con fallback 200.html
import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { appVersion } from '@platform/config/version';

// sello de cada build: un deploy sin bump de VERSION también cambia _app/version.json y las pestañas se enteran.
// kit evalúa este fichero varias veces por build (build anidado del cliente, worker del fallback): el sello vive en
// el env para que todas compartan el mismo; si no, el 200.html y los chunks buscan globals distintos y la spa no arranca
const BUILD_STAMP_ENV = 'JEVI_BUILD_STAMP';
const BUILD_STAMP = (process.env[BUILD_STAMP_ENV] ??= Date.now().toString(36));
const VERSION_POLL_MS = 60_000;

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter({ fallback: '200.html' }),
    version: { name: [appVersion(), BUILD_STAMP].filter(Boolean).join('+'), pollInterval: VERSION_POLL_MS },
    // csp aplicada (meta en el html, hashes del bootstrap inline). style-src admite inline: los style="" del
    // marcado de svelte; frame-ancestors no cabe en un meta y lo pone la api (x-frame-options)
    csp: {
      mode: 'hash',
      directives: {
        'default-src': ['self'],
        'script-src': ['self'],
        'style-src': ['self', 'unsafe-inline'],
        'img-src': ['self', 'data:', 'blob:'],
        'font-src': ['self'],
        'connect-src': ['self'],
        'manifest-src': ['self'],
        'worker-src': ['self'],
        'object-src': ['none'],
        'base-uri': ['none'],
        'form-action': ['self'],
      },
    },
  },
};

export default config;
