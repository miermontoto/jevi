// el vínculo de un runner en la spa: el detalle que oauth-as da de una petición de /authorize, la decisión, la
// re-comprobación del destino antes de navegar (la misma política que la api) y la foto de una comida re-codificada
import { safeRedirectTarget, REDIRECT_POLICY } from '@platform/oauth-as/redirects';
import { MEAL_PHOTO_CLIENT_PX } from '@jevi/contracts';

/** lo que la pantalla de consent necesita del detalle de oauth-as (GET /oauth/authorize/requests/:id) */
export interface RunnerConsentDetail {
  request: string;
  client: { id: string; name: string | null; registeredAt: number };
  redirect: { origin: string; oob: boolean };
  user: { id: number; label?: string } | null;
  csrf: string | null;
}

export const RUNNER_DECISION = { approve: 'approve', deny: 'deny' } as const;
export type RunnerDecisionAction = (typeof RUNNER_DECISION)[keyof typeof RUNNER_DECISION];
export interface RunnerDecision {
  request: string;
  action: RunnerDecisionAction;
  csrf: string;
}

/** el destino de la decisión solo si cabe en la política 'runner' de este origen (null = no navegar) */
export const runnerRedirect = (redirectTo: string): string | null => safeRedirectTarget(redirectTo, REDIRECT_POLICY.runner, location.origin);

const PHOTO_TYPE = 'image/jpeg';
const PHOTO_QUALITY = 0.85;

/**
 * la foto a jpeg de MEAL_PHOTO_CLIENT_PX de lado como mucho, con la orientación aplicada y sin metadatos (el canvas no
 * los copia). si el navegador no la decodifica (heic fuera de safari), va tal cual y la api dice si la admite
 */
export async function shrinkPhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, MEAL_PHOTO_CLIENT_PX / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.convertToBlob({ type: PHOTO_TYPE, quality: PHOTO_QUALITY });
}
