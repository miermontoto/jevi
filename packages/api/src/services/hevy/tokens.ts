// tokens oauth de hevy por titular: sellados en reposo con la secret box (aad = columna + titular: un texto cifrado
// no sirve en otra fila) y renovados bajo un mutex por conexión: la primera llamada que ve el access token caducado
// (o rechazado) refresca y las demás esperan ese mismo refresh. el refresh token rota y vale una vez, así que el
// nuevo se guarda antes de usar el access token; invalid_grant deja la conexión rota hasta reconectar. todo va por
// enlace (titular + cuenta de hevy): un refresh en vuelo de un enlace anterior no alimenta ni rompe el nuevo
import { createSecretBox, type SecretBox } from '@platform/auth';
import { createLogger } from '@platform/observability';
import { config } from '../../config.js';
import { getHevyConnection, saveHevyTokens, setHevyStatus, type SealedHevyTokens } from '../../queries/hevy.js';
import { HEVY_TOKEN_SKEW_MS } from '../../constants.js';
import { createHevyApi, HevyInvalidGrantError, requestHevyTokens, type HevyApi, type HevyCallOptions, type HevyTokens } from './client.js';

const log = createLogger('hevy');
const MS_PER_S = 1000;
const ACCESS_AAD = 'hevy.access';
const REFRESH_AAD = 'hevy.refresh';

// la conexión no existe, está rota o hevy no está configurado: nada que sincronizar hasta reconectar
export class HevyNotConnectedError extends Error {}

let cachedBox: { key: string; box: SecretBox } | null = null;

// caja de la config vigente (se rehace si cambian las claves); null sin SECRET_BOX_KEYS
function secretBox(): SecretBox | null {
  const cfg = config.secretBox;
  if (!cfg) return null;
  const key = `${cfg.currentKid}|${Object.entries(cfg.keys).map(([kid, bytes]) => `${kid}:${bytes.toString('base64')}`)}`;
  if (cachedBox?.key !== key) cachedBox = { key, box: createSecretBox(cfg.keys, cfg.currentKid) };
  return cachedBox.box;
}

// conectar exige la app oauth y la secret box: sin una de las dos, la función se apaga (el arranque no)
export const hevyAvailable = (): boolean => Boolean(config.hevy && secretBox());

function requireBox(): SecretBox {
  const box = secretBox();
  if (!box || !config.hevy) throw new HevyNotConnectedError('hevy sin configurar');
  return box;
}

const aad = (column: string, userId: number) => `${column}:${userId}`;

export const sealHevyTokens = (userId: number, tokens: HevyTokens): SealedHevyTokens => {
  const box = requireBox();
  return {
    accessEnc: box.seal(tokens.access_token, aad(ACCESS_AAD, userId)),
    refreshEnc: box.seal(tokens.refresh_token, aad(REFRESH_AAD, userId)),
    expiresAt: new Date(Date.now() + tokens.expires_in * MS_PER_S),
  };
};

// refresh en curso por enlace (`titular:cuenta de hevy`): el mutex de la conexión
const refreshing = new Map<string, Promise<string>>();

async function refreshHevyTokens(userId: number, hevyUserId: string, refreshEnc: string): Promise<string> {
  try {
    const tokens = await requestHevyTokens({ grant_type: 'refresh_token', refresh_token: requireBox().open(refreshEnc, aad(REFRESH_AAD, userId)) });
    saveHevyTokens(userId, hevyUserId, sealHevyTokens(userId, tokens));
    return tokens.access_token;
  } catch (err) {
    if (err instanceof HevyInvalidGrantError) {
      setHevyStatus(userId, hevyUserId, 'broken');
      log.warn(`hevy rechazó el refresh token del titular ${userId}: conexión rota hasta reconectar`);
    }
    throw err;
  }
}

/** access token vigente del enlace; `rejected` (el que acaba de dar 401) fuerza el refresh si sigue guardado */
export async function hevyAccessToken(userId: number, hevyUserId: string, rejected?: string): Promise<string> {
  const box = requireBox();
  const conn = getHevyConnection(userId);
  if (conn?.status !== 'active' || conn.hevyUserId !== hevyUserId) throw new HevyNotConnectedError(`el titular ${userId} ya no tiene ese enlace de hevy activo`);
  const current = box.open(conn.accessEnc, aad(ACCESS_AAD, userId));
  if (rejected ? current !== rejected : conn.expiresAt.getTime() - HEVY_TOKEN_SKEW_MS > Date.now()) return current;
  const key = `${userId}:${hevyUserId}`;
  const inFlight = refreshing.get(key);
  if (inFlight) return inFlight;
  const pending = refreshHevyTokens(userId, hevyUserId, conn.refreshEnc).finally(() => refreshing.delete(key));
  refreshing.set(key, pending);
  return pending;
}

// con `options.maxWaitMs`, interactiva: no espera más al presupuesto y su 429 no lo pausa para todos
export const hevyApiFor = (userId: number, hevyUserId: string, options?: HevyCallOptions): HevyApi =>
  createHevyApi({ token: () => hevyAccessToken(userId, hevyUserId), renew: (rejected) => hevyAccessToken(userId, hevyUserId, rejected) }, options);
