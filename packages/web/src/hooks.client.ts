// rum de openobserve (@platform/observability/browser) apagado: con storage none el sdk no se importa ni arranca, así
// que no guarda nada en el navegador (el texto de cookies de la política de privacidad depende de ello) y captureError
// y trackNavigations no hacen nada. encenderlo (cookie o memory) cambia ese texto
import type { HandleClientError } from '@sveltejs/kit';
import { version } from '$app/environment';
import { BROWSER_STORAGE, captureError, initBrowserTelemetry } from '@platform/observability/browser';

// una ruta inexistente no es un fallo de la app
const NOT_FOUND = 404;
const SERVICE = 'jevi-web';

initBrowserTelemetry({ service: SERVICE, version, apiOrigin: import.meta.env.VITE_API_BASE ?? '', storage: BROWSER_STORAGE.none });

// errores de load y de navegación: sveltekit se los queda y no llegan a window.onerror
export const handleError: HandleClientError = ({ error, status }) => {
  if (status !== NOT_FOUND) captureError(error, { status });
};
