// configuración de la instancia desde el entorno, perezosa: cada valor se lee y valida al usarlo, nunca al importar
// (index.ts importa todo antes de que loadAppEnv cargue el .env). una variable nueva entra aquí, no como
// process.env suelto.
import {
  BACKUP,
  FOODS_DB_DEFAULT_PATH,
  MEDIA_DIR_DEFAULT,
  HEVY_AI_APPROVAL_DEFAULT,
  HEVY_AI_APPROVALS,
  HEVY_ROUTINE_WRITE,
  type HevyRoutineWrite,
  HEVY_CALLBACK_PATH,
  OIDC_CALLBACK_PATH,
  OIDC_ISSUER_DEFAULT,
  type HevyAiApproval,
} from './constants.js';

// bytes de una clave aes-256-gcm de la secret box
const SECRET_BOX_KEY_BYTES = 32;
const KID_SEPARATOR = ':';
const LIST_SEPARATOR = ',';
const FLAG_ON = '1';
// los entornos donde el host de runners falso puede existir: fuera de ellos, pedirlo es un error de despliegue
const FAKE_HOST_ENVS: ReadonlySet<string> = new Set(['development', 'test']);
// en producción el emisor oauth, los recursos y /mcp salen de PUBLIC_BASE_URL, nunca de la cabecera Host
const PRODUCTION_ENV = 'production';

// el valor sin espacios a los lados; undefined si falta o queda vacío
const text = (name: string): string | undefined => process.env[name]?.trim() || undefined;
// una url base sin barra final
const baseUrl = (name: string): string | undefined => text(name)?.replace(/\/+$/, '') || undefined;

export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface OAuthClientConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface BackupConfig {
  dir: string;
  recipient: string;
}

// destinatario age (x25519 o post-cuántico): la clave pública, nunca la identidad
const AGE_RECIPIENT_RE = /^age1[0-9a-z]+$/;

export interface SecretBoxConfig {
  keys: Readonly<Record<string, Buffer>>;
  currentKid: string;
}

// SECRET_BOX_KEYS="<kid>:<base64 de 32 bytes>,…": lanza con una entrada mal formada, nunca una clave corta en silencio
function secretBoxKeys(raw: string): Record<string, Buffer> {
  return Object.fromEntries(
    raw.split(LIST_SEPARATOR).map((entry) => {
      const [kid, b64] = entry.trim().split(KID_SEPARATOR);
      const key = Buffer.from(b64 ?? '', 'base64');
      if (!kid || key.length !== SECRET_BOX_KEY_BYTES) throw new Error(`SECRET_BOX_KEYS inválido: "${kid ?? ''}" necesita ${SECRET_BOX_KEY_BYTES} bytes en base64`);
      return [kid, key];
    }),
  );
}

export const config = {
  /** ruta de foods.sqlite (FOODS_DB_PATH, relativa al cwd); si no existe, la búsqueda sigue con los propios y off */
  get foodsDbPath(): string {
    return text('FOODS_DB_PATH') ?? FOODS_DB_DEFAULT_PATH;
  },
  /** origen público canónico (PUBLIC_BASE_URL) sin barra final; null sin configurar (en producción, lanza) */
  get publicOrigin(): string | null {
    const origin = baseUrl('PUBLIC_BASE_URL') ?? null;
    if (!origin && process.env.NODE_ENV === PRODUCTION_ENV) throw new Error('PUBLIC_BASE_URL es obligatorio con NODE_ENV production');
    return origin;
  },
  /** cliente oidc de mier id; null sin client id, secret o redirect (explícito o derivado de PUBLIC_BASE_URL) */
  get oidc(): OidcConfig | null {
    const clientId = text('OIDC_CLIENT_ID');
    const clientSecret = text('OIDC_CLIENT_SECRET');
    const origin = config.publicOrigin;
    const redirectUri = text('OIDC_REDIRECT_URI') ?? (origin && `${origin}${OIDC_CALLBACK_PATH}`);
    if (!clientId || !clientSecret || !redirectUri) return null;
    return { issuer: baseUrl('OIDC_ISSUER') ?? OIDC_ISSUER_DEFAULT, clientId, clientSecret, redirectUri };
  },
  /** app oauth de hevy (HEVY_CLIENT_ID + HEVY_CLIENT_SECRET, redirect explícito o derivado de PUBLIC_BASE_URL); null si falta algo */
  get hevy(): OAuthClientConfig | null {
    const clientId = text('HEVY_CLIENT_ID');
    const clientSecret = text('HEVY_CLIENT_SECRET');
    const origin = config.publicOrigin;
    const redirectUri = text('HEVY_REDIRECT_URI') ?? (origin && `${origin}${HEVY_CALLBACK_PATH}`);
    return clientId && clientSecret && redirectUri ? { clientId, clientSecret, redirectUri } : null;
  },
  /** el directorio de los backups (BACKUP_DIR): se poda aunque no haya destinatario */
  get backupDir(): string {
    return text('BACKUP_DIR') ?? BACKUP.dirDefault;
  },
  /** backups cifrados (BACKUP_AGE_RECIPIENT, BACKUP_DIR); null sin destinatario. lanza si no es una clave pública age */
  get backup(): BackupConfig | null {
    const recipient = text('BACKUP_AGE_RECIPIENT');
    if (!recipient) return null;
    if (!AGE_RECIPIENT_RE.test(recipient)) throw new Error('BACKUP_AGE_RECIPIENT inválido: debe ser la clave pública age (age1…), nunca la identidad');
    return { dir: this.backupDir, recipient };
  },
  /** claves de la secret box (tokens de hevy en reposo); null sin claves. el kid actual debe estar entre ellas */
  get secretBox(): SecretBoxConfig | null {
    const raw = text('SECRET_BOX_KEYS');
    if (!raw) return null;
    const keys = secretBoxKeys(raw);
    const currentKid = text('SECRET_BOX_CURRENT_KID') ?? '';
    if (!(currentKid in keys)) throw new Error(`SECRET_BOX_CURRENT_KID inválido: "${currentKid}" no está en SECRET_BOX_KEYS`);
    return { keys, currentKid };
  },
  /** puerta de ia de hevy (HEVY_AI_APPROVAL); un valor desconocido cuenta como none: falla cerrada */
  get hevyAiApproval(): HevyAiApproval {
    const value = text('HEVY_AI_APPROVAL');
    return HEVY_AI_APPROVALS.find((approval) => approval === value) ?? HEVY_AI_APPROVAL_DEFAULT;
  },
  /** escribir rutinas en hevy (HEVY_ROUTINE_WRITE=on); apagado por defecto: las propuestas se generan y se ven, pero
   *  aplicarlas responde hevy_write_off sin llamar a hevy */
  get hevyRoutineWrite(): HevyRoutineWrite {
    return text('HEVY_ROUTINE_WRITE') === HEVY_ROUTINE_WRITE.on ? HEVY_ROUTINE_WRITE.on : HEVY_ROUTINE_WRITE.off;
  },
  /** cuentas del responsable (HEVY_AI_OWNER_SUBS, subs de mier id separados por comas): bajo none, las únicas cuyos datos de hevy llegan a un agente */
  get hevyAiOwnerSubs(): ReadonlySet<string> {
    return new Set((text('HEVY_AI_OWNER_SUBS') ?? '').split(LIST_SEPARATOR).map((sub) => sub.trim()).filter(Boolean));
  },
  /** el host de runners falso en memoria (AGENT_FAKE_HOST=1): solo con NODE_ENV development o test; en otro entorno lanza */
  get agentFakeHost(): boolean {
    if (text('AGENT_FAKE_HOST') !== FLAG_ON) return false;
    const env = process.env.NODE_ENV ?? '';
    if (!FAKE_HOST_ENVS.has(env)) throw new Error(`AGENT_FAKE_HOST=1 solo vale con NODE_ENV development o test (es "${env}")`);
    return true;
  },
  /** el escaparate (DEMO_ENABLED=1): sesiones de solo lectura de la cuenta de demostración; apagado por defecto */
  get demoEnabled(): boolean {
    return text('DEMO_ENABLED') === FLAG_ON;
  },
  /** el almacén de fotos de comida (MEDIA_DIR, relativo al cwd): blobs por contenido, ya sin metadatos */
  get mediaDir(): string {
    return text('MEDIA_DIR') ?? MEDIA_DIR_DEFAULT;
  },
};
