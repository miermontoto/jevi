// entrypoint de la api: env → telemetría → db (migraciones al abrir) → trabajos → servidor http
import { loadAppEnv, startApiServer } from '@platform/core-api';
import { every, initTelemetry } from '@platform/observability';
import app from './app.js';
import { closeDb, getDb } from './db/connection.js';
import { startAgentJobs } from './jobs/agent.js';
import { startWeeklyJobs } from './jobs/weekly.js';
import { startBackupJob } from './jobs/backup.js';
import { startHevyJobs } from './jobs/hevy.js';
import { startLedgerJob } from './jobs/ledger.js';
import { startOffJobs } from './jobs/off.js';
import { cleanupExpiredSessions } from './services/auth.js';
import { config } from './config.js';
import { APP_NAME, SESSION_SWEEP_INTERVAL_MS, VERSION } from './constants.js';

// .env desde la raíz de la app (dev) o el cwd (docker); .env.local sobrescribe
loadAppEnv(import.meta.url);
// export otlp solo con OTEL_EXPORTER_OTLP_ENDPOINT
initTelemetry({ service: APP_NAME, version: VERSION });

// lanza antes de abrir nada si AGENT_FAKE_HOST se pide fuera de development o test, o si producción no tiene
// PUBLIC_BASE_URL
const fakeHost = config.agentFakeHost;
void config.publicOrigin;
getDb();
const stopJobs = [every('sweep sessions', SESSION_SWEEP_INTERVAL_MS, cleanupExpiredSessions), startHevyJobs(), startOffJobs(), startBackupJob(), startLedgerJob(), startAgentJobs(), startWeeklyJobs()];
// el host de runners es el de verdad (app.ts); en desarrollo, con AGENT_FAKE_HOST, el falso en memoria
if (fakeHost) stopJobs.push((await import('./jobs/agent-dev.js')).startDevAgentHost());

startApiServer(app, {
  name: APP_NAME,
  version: VERSION,
  onShutdown: () => stopJobs.forEach((stop) => stop()),
  afterClose: closeDb,
});
