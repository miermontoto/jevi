// enlace y desenlace de una cuenta de hevy. conectar exige el consentimiento de datos de salud vigente; el code se
// cambia por tokens, el perfil da el hevy_user_id y una cuenta ya enlazada a otro titular solo se mueve con
// confirmación explícita (relink), purgando antes lo de hevy del titular anterior. desconectar purga toda fila de
// hevy en la misma petición y apunta el borrado; hevy no publica un endpoint de revocación, así que revocar es
// borrar los tokens sellados (el access token caduca solo en 1 h)
import { HEVY_AUTHORIZE_URL, HEVY_INTERACTIVE_WAIT_MS, HEVY_POLL, HEVY_RECENT_WORKOUTS, HEVY_SCOPES, HEVY_WORKOUT_URL, HTTP_STATUS } from '../../constants.js';
import { config } from '../../config.js';
import { recordAudit } from '../../queries/audit.js';
import { hasActiveConsent } from '../../queries/consents.js';
import {
  findHevyConnectionByHevyUser,
  getHevyConnection,
  listHevyWorkouts,
  purgeHevyData,
  saveHevyLink,
  touchHevyActivity,
} from '../../queries/hevy.js';
import type { HevyStatusResponse, HevyWorkoutSummary } from '@jevi/contracts';
import { createHevyApi, HevyHttpError, HevyShapeError, requestHevyTokens } from './client.js';
import { enqueueHevySync } from './sync.js';
import { hevyAvailable, sealHevyTokens } from './tokens.js';

const HEALTH_CONSENT = 'health_data';
const CONNECT_SYNC_KEY = 'connect';

export const hasHealthConsent = (userId: number): boolean => hasActiveConsent(userId, HEALTH_CONSENT);

/** url de autorización de hevy (sin scope: van fijados en la app); null sin configurar */
export function hevyAuthorizeUrl(state: string): string | null {
  const cfg = config.hevy;
  return cfg && hevyAvailable() ? `${HEVY_AUTHORIZE_URL}?${new URLSearchParams({ client_id: cfg.clientId, redirect_uri: cfg.redirectUri, state })}` : null;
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
  if (owner && owner.userId !== userId) {
    if (!relink) return 'linked_elsewhere';
    purgeHevyData(owner.userId);
    recordAudit(owner.userId, 'hevy.disconnect');
  }
  const mine = getHevyConnection(userId);
  if (mine && mine.hevyUserId !== profile.id) purgeHevyData(userId);

  saveHevyLink(userId, { hevyUserId: profile.id, username: profile.username ?? tokens.username ?? null, scopes: HEVY_SCOPES, ...sealHevyTokens(userId, tokens) });
  recordAudit(userId, 'hevy.connect');
  enqueueHevySync(userId, CONNECT_SYNC_KEY);
  return 'connected';
}

/** desconecta y purga toda fila de hevy del titular; false si no tenía conexión */
export function disconnectHevy(userId: number): boolean {
  const connected = getHevyConnection(userId) !== null;
  purgeHevyData(userId);
  if (connected) recordAudit(userId, 'hevy.disconnect');
  return connected;
}

/** estado para la web; mirarlo cuenta como uso de jevi (sondeo cada 30 min en vez de a diario) */
export function hevyStatus(userId: number): HevyStatusResponse {
  touchHevyActivity(userId, new Date(), HEVY_POLL.touchMs);
  const conn = getHevyConnection(userId);
  return {
    available: hevyAvailable(),
    healthConsent: hasHealthConsent(userId),
    connection: conn && {
      username: conn.username,
      status: conn.status,
      connectedAt: conn.connectedAt.getTime(),
      lastSyncAt: conn.lastSyncAt?.getTime() ?? null,
      backfilling: !conn.eventsWatermark || conn.workoutsPage !== null || conn.measurementsPage !== null,
    },
  };
}

interface StoredWorkout {
  exercises?: { title?: string | null }[];
}

/** entrenos recientes, solo lectura, con su enlace a hevy */
export const recentHevyWorkouts = (userId: number): HevyWorkoutSummary[] =>
  listHevyWorkouts(userId, HEVY_RECENT_WORKOUTS).map((row) => ({
    id: row.id,
    title: row.title ?? '',
    startTime: row.startTime?.getTime() ?? 0,
    endTime: row.endTime?.getTime() ?? 0,
    exercises: ((JSON.parse(row.payloadJson ?? '{}') as StoredWorkout).exercises ?? []).flatMap((exercise) => (exercise.title ? [exercise.title] : [])),
    url: `${HEVY_WORKOUT_URL}${encodeURIComponent(row.id)}`,
  }));
