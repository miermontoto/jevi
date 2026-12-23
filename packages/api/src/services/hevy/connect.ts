// enlace y desenlace de una cuenta de hevy. conectar exige el consentimiento de datos de salud vigente; cada intento
// guarda en servidor su state (de un solo uso, atado a la sesión); el code se cambia por tokens, el perfil da el hevy_user_id y una cuenta ya enlazada a otro titular solo se mueve con
// confirmación explícita (relink), purgando antes lo de hevy del titular anterior. desconectar purga toda fila de
// hevy en la misma petición y apunta el borrado; hevy no publica un endpoint de revocación, así que revocar es
// borrar los tokens sellados (el access token caduca solo en 1 h)
import { createHash, randomBytes } from 'node:crypto';
import {
  HEVY_AUTHORIZE_URL,
  HEVY_INTERACTIVE_WAIT_MS,
  HEVY_POLL,
  HEVY_RECENT_WORKOUTS,
  HEVY_SCOPES,
  HEVY_STATE_MAX_PENDING,
  HEVY_STATE_TTL_S,
  HEVY_WORKOUT_URL,
  HTTP_STATUS,
} from '../../constants.js';
import { config } from '../../config.js';
import { recordAudit } from '../../queries/audit.js';
import { hasActiveConsent } from '../../queries/consents.js';
import {
  findHevyConnectionByHevyUser,
  findHevyWorkout,
  getHevyConnection,
  listHevyWorkouts,
  purgeHevyData,
  saveHevyLink,
  touchHevyActivity,
  type WorkoutCursor,
} from '../../queries/hevy.js';
import { HEALTH_DATA_CONSENT, type HevyStatusResponse, type HevyWorkoutsResponse, type HevyWorkoutSummary } from '@jevi/contracts';
import { cancelAgentRuns } from '../agent/revoke.js';
import { createHevyApi, HevyHttpError, HevyShapeError, requestHevyTokens } from './client.js';
import { enqueueHevySync } from './sync.js';
import { hevyAvailable, sealHevyTokens } from './tokens.js';

const CONNECT_SYNC_KEY = 'connect';

const STATE_BYTES = 32;
const MS_PER_S = 1000;

// intento de conexión: la sesión que lo abrió (sha256 de su token) y si el titular confirmó mover la cuenta
export interface PendingHevyConnect {
  sid: string;
  relink: boolean;
  expiresAt: number;
}

// intentos abiertos por sha256 de su state. en memoria y no en una tabla: un solo proceso y 10 min de vida, así que
// un reinicio solo obliga a pulsar conectar otra vez, y no queda nada en disco que barrer. ttl fijo: el orden de
// inserción es el de caducidad y podar es mirar el principio (también lo que pase del tope)
const pendingConnects = new Map<string, PendingHevyConnect>();
const stateKey = (state: string) => createHash('sha256').update(state).digest('hex');

/** abre un intento: el state (para la cookie) y la url de autorización (sin scope: van fijados en la app); null sin
 * hevy configurado */
export function startHevyConnect(sid: string, relink: boolean): { state: string; url: string } | null {
  const cfg = config.hevy;
  if (!cfg || !hevyAvailable()) return null;
  const now = Date.now();
  for (const [key, pending] of pendingConnects) {
    if (pending.expiresAt > now && pendingConnects.size < HEVY_STATE_MAX_PENDING) break;
    pendingConnects.delete(key);
  }
  const state = randomBytes(STATE_BYTES).toString('base64url');
  pendingConnects.set(stateKey(state), { sid, relink, expiresAt: now + HEVY_STATE_TTL_S * MS_PER_S });
  return { state, url: `${HEVY_AUTHORIZE_URL}?${new URLSearchParams({ client_id: cfg.clientId, redirect_uri: cfg.redirectUri, state })}` };
}

/** el intento de `state`, una sola vez (se borra al buscarlo); null si no existe o caducó */
export function takeHevyConnect(state: string): PendingHevyConnect | null {
  const key = stateKey(state);
  const pending = pendingConnects.get(key);
  pendingConnects.delete(key);
  return pending && pending.expiresAt > Date.now() ? pending : null;
}

export type HevyLinkOutcome = 'connected' | 'linked_elsewhere';

/** cambia el code por tokens, resuelve la cuenta de hevy y la enlaza al titular; encola el backfill */
export async function linkHevyAccount(userId: number, code: string, relink: boolean): Promise<HevyLinkOutcome> {
  const interactive = { maxWaitMs: HEVY_INTERACTIVE_WAIT_MS };
  const tokens = await requestHevyTokens({ grant_type: 'authorization_code', code }, interactive);
  const api = createHevyApi({ token: async () => tokens.access_token, renew: () => Promise.reject(new HevyHttpError(HTTP_STATUS.unauthorized)) }, interactive);
  const profile = await api.userInfo();
  if (!profile?.id || (tokens.user_id && tokens.user_id !== profile.id)) throw new HevyShapeError('perfil de hevy sin id o distinto del del token');

  const owner = findHevyConnectionByHevyUser(profile.id);
  // los runs vivos se cancelan antes de la purga, que borra los que vieron datos de hevy: así se revocan sus tokens
  if (owner && owner.userId !== userId) {
    if (!relink) return 'linked_elsewhere';
    cancelAgentRuns(owner.userId);
    purgeHevyData(owner.userId);
    recordAudit(owner.userId, 'hevy.disconnect');
  }
  const mine = getHevyConnection(userId);
  if (mine && mine.hevyUserId !== profile.id) {
    cancelAgentRuns(userId);
    purgeHevyData(userId);
  }

  saveHevyLink(userId, { hevyUserId: profile.id, username: profile.username ?? tokens.username ?? null, scopes: HEVY_SCOPES, ...sealHevyTokens(userId, tokens) });
  recordAudit(userId, 'hevy.connect');
  enqueueHevySync(userId, CONNECT_SYNC_KEY);
  return 'connected';
}

/** desconecta y purga toda fila de hevy del titular (`at`: el instante del borrado); false si no tenía conexión */
export function disconnectHevy(userId: number, at = new Date()): boolean {
  const connected = getHevyConnection(userId) !== null;
  // los runs vivos del titular pudieron ver datos de hevy: se cancelan con sus tokens antes de que la purga los borre
  cancelAgentRuns(userId);
  purgeHevyData(userId, at);
  if (connected) recordAudit(userId, 'hevy.disconnect');
  return connected;
}

/** estado para la web; mirarlo cuenta como uso de jevi (sondeo cada 30 min en vez de a diario) */
export function hevyStatus(userId: number): HevyStatusResponse {
  touchHevyActivity(userId, new Date(), HEVY_POLL.touchMs);
  const conn = getHevyConnection(userId);
  return {
    available: hevyAvailable(),
    healthConsent: hasActiveConsent(userId, HEALTH_DATA_CONSENT),
    connection: conn && {
      username: conn.username,
      status: conn.status,
      connectedAt: conn.connectedAt.getTime(),
      lastSyncAt: conn.lastSyncAt?.getTime() ?? null,
      backfilling: !conn.eventsWatermark || conn.eventsPage !== null || conn.workoutsPage !== null || conn.measurementsPage !== null,
    },
  };
}

interface StoredWorkout {
  exercises?: { title?: string | null }[];
}

const workoutSummary = (row: ReturnType<typeof listHevyWorkouts>[number]): HevyWorkoutSummary => ({
  id: row.id,
  title: row.title ?? '',
  startTime: row.startTime?.getTime() ?? 0,
  endTime: row.endTime?.getTime() ?? 0,
  exercises: ((JSON.parse(row.payloadJson ?? '{}') as StoredWorkout).exercises ?? []).flatMap((exercise) => (exercise.title ? [exercise.title] : [])),
  url: `${HEVY_WORKOUT_URL}${encodeURIComponent(row.id)}`,
});

/** una página de entrenos, solo lectura, con su enlace a hevy: los más recientes o los anteriores a `before` */
export function hevyWorkoutsPage(userId: number, before?: WorkoutCursor): HevyWorkoutsResponse {
  const rows = listHevyWorkouts(userId, HEVY_RECENT_WORKOUTS + 1, before);
  const page = rows.slice(0, HEVY_RECENT_WORKOUTS);
  const last = page.at(-1);
  return { workouts: page.map(workoutSummary), next: rows.length > page.length && last?.startTime ? `${last.startTime.getTime()}.${last.id}` : null };
}

export const hevyWorkoutById = (userId: number, id: string): HevyWorkoutsResponse => {
  const row = findHevyWorkout(userId, id);
  return { workouts: row ? [workoutSummary(row)] : [], next: null };
};
