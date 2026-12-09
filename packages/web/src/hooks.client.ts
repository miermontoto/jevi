// rum de openobserve (@platform/observability/browser): vistas por ruta, llamadas a la api enlazadas con su traza,
// errores y web vitals como `jevi-web`, por el proxy de la api (mismo origen)
import type { HandleClientError } from '@sveltejs/kit';
import { version } from '$app/environment';
import { captureError, initBrowserTelemetry } from '@platform/observability/browser';

// una ruta inexistente no es un fallo de la app
const NOT_FOUND = 404;
const SERVICE = 'jevi-web';

initBrowserTelemetry({ service: SERVICE, version, apiOrigin: import.meta.env.VITE_API_BASE ?? '' });

// errores de load y de navegación: sveltekit se los queda y no llegan a window.onerror
export const handleError: HandleClientError = ({ error, status }) => {
  if (status !== NOT_FOUND) captureError(error, { status });
};
