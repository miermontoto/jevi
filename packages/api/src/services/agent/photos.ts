// las fotos de comida: prepareImage (solo jpeg, png y webp; tipo por los bytes, metadatos fuera, tope de píxeles) y el
// almacén de blobs por contenido de @platform/media bajo MEDIA_DIR. la fila va antes que el blob: el barrido, que borra
// el blob que ninguna fila cita, nunca se lleva uno a medio subir. el adjunto se llama photo-<n>.<ext> por su tipo
// olfateado, nunca con un nombre del titular: el prompt que lo nombra solo lleva datos fijos
import { createBlobStore, IMAGE_MIME, prepareImage, type BlobStore, type PreparedImage } from '@platform/media';
import { createLogger } from '@platform/observability';
import type { V0Attachment } from '@platform/runner-protocol';
import { MEAL_PHOTO_MAX_BYTES, type MealEstimateStatus } from '@jevi/contracts';
import { config } from '../../config.js';
import { deleteExpiredMealPhotos, deleteMealPhotos, insertMealPhoto, isMealPhotoCited, listMealPhotos } from '../../queries/meal-photos.js';
import { MEAL_PHOTO } from '../../constants.js';

const log = createLogger('meal-photos');
const EXTENSION: Readonly<Record<string, string>> = { [IMAGE_MIME.jpeg]: 'jpg', [IMAGE_MIME.png]: 'png', [IMAGE_MIME.webp]: 'webp' };
const ALLOW = [IMAGE_MIME.jpeg, IMAGE_MIME.png, IMAGE_MIME.webp];
// la retención cuenta desde que la estimación dejó de estar abierta
const CLOSED: readonly MealEstimateStatus[] = ['confirmed', 'discarded', 'expired'];
const FIRST = 1;

export const mealPhotoName = (n: number, mime: string): string => `photo-${n}.${EXTENSION[mime]}`;

/** la subida, lista para guardar; lanza MediaError (tipo, tamaño, píxeles, estructura) */
export const prepareMealPhoto = (bytes: Uint8Array): PreparedImage => prepareImage(bytes, { allow: ALLOW, maxPx: MEAL_PHOTO.maxPx, maxBytes: MEAL_PHOTO_MAX_BYTES });

export class MealPhotoStore {
  constructor(private readonly blobs: BlobStore) {}

  /** los adjuntos del run de la estimación (la lista entera en cada claim) */
  attachments(userId: number, estimateId: number): V0Attachment[] {
    return listMealPhotos(userId, estimateId).map((row) => ({ n: row.n, name: mealPhotoName(row.n, row.mime), size: row.size, sha256: row.sha256, mimeType: row.mime }));
  }

  async open(userId: number, estimateId: number, n: number): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
    const row = listMealPhotos(userId, estimateId).find((photo) => photo.n === n);
    const bytes = row ? await this.blobs.get(row.sha256) : null;
    return row && bytes ? { bytes, mimeType: row.mime } : null;
  }

  async save(userId: number, estimateId: number, image: PreparedImage): Promise<void> {
    insertMealPhoto(userId, { estimateId, n: FIRST, sha256: image.sha256, mime: image.mime, size: image.bytes.byteLength });
    await this.blobs.put(image.bytes);
  }

  /** tras una purga del titular: sus filas que queden y todo blob que ya no cite nadie; nunca lanza */
  async purge(userId: number): Promise<number> {
    try {
      deleteMealPhotos(userId);
      return await this.orphans();
    } catch (err) {
      log.warn('purga de fotos fallida:', (err as Error).message);
      return 0;
    }
  }

  /** retención (30 días desde que cerró la estimación) y blobs huérfanos; nunca lanza */
  async sweep(nowMs: number): Promise<number> {
    try {
      deleteExpiredMealPhotos(CLOSED, new Date(nowMs - MEAL_PHOTO.retentionMs));
      return await this.orphans();
    } catch (err) {
      log.warn('barrido de fotos fallido:', (err as Error).message);
      return 0;
    }
  }

  private async orphans(): Promise<number> {
    let removed = 0;
    for await (const sha of this.blobs.list()) if (!isMealPhotoCited(sha) && (await this.blobs.delete(sha))) removed += 1;
    return removed;
  }
}

let store: MealPhotoStore | null = null;
// perezoso: MEDIA_DIR se lee tras cargar el .env
export const mealPhotos = (): MealPhotoStore => (store ??= new MealPhotoStore(createBlobStore({ root: config.mediaDir })));
