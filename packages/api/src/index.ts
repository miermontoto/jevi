// entrypoint de la api: env → telemetría → db (migraciones al abrir) → trabajos → servidor http
import { loadAppEnv, startApiServer } from '@platform/core-api';
import { every, initTelemetry } from '@platform/observability';
import app from './app.js';
import { closeDb, getDb } from './db/connection.js';
import { cleanupExpiredSessions } from './services/auth.js';
import { APP_NAME, SESSION_SWEEP_INTERVAL_MS, VERSION } from './constants.js';

// .env desde la raíz de la app (dev) o el cwd (docker); .env.local sobrescribe
loadAppEnv(import.meta.url);
// export otlp solo con OTEL_EXPORTER_OTLP_ENDPOINT
initTelemetry({ service: APP_NAME, version: VERSION });

getDb();
const stopSweep = every('sweep sessions', SESSION_SWEEP_INTERVAL_MS, cleanupExpiredSessions);

startApiServer(app, {
  name: APP_NAME,
  version: VERSION,
  onShutdown: stopSweep,
  afterClose: closeDb,
});
