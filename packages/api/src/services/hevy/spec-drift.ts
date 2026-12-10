// aviso semanal de deriva de la spec de hevy: compara la publicada con la que generó openapi.d.ts (sha256 y etag de
// openapi.meta.json). solo avisa en el log: regenerar es `pnpm --filter @jevi/api hevy:types` y revisar el diff
import { createHash } from 'node:crypto';
import { createLogger, type JobContext } from '@platform/observability';
import { HEVY_REQUEST_TIMEOUT_MS, HEVY_SPEC_URL, HTTP_STATUS } from '../../constants.js';
import generated from './openapi.meta.json' with { type: 'json' };

const log = createLogger('hevy');
const NOT_MODIFIED = 304;

// etag de la última copia que coincidió con la generada: con él, una semana sin cambios es un 304 sin cuerpo
let matchedEtag: string | null = generated.etag;

export type SpecDrift = 'unchanged' | 'drift';

export async function checkHevySpecDrift(job?: JobContext): Promise<SpecDrift> {
  const res = await fetch(HEVY_SPEC_URL, {
    headers: matchedEtag ? { 'if-none-match': matchedEtag } : {},
    signal: AbortSignal.timeout(HEVY_REQUEST_TIMEOUT_MS),
  });
  if (res.status === NOT_MODIFIED) return 'unchanged';
  if (res.status !== HTTP_STATUS.ok) throw new Error(`spec de hevy: http ${res.status}`);
  const sha256 = createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');
  const etag = res.headers.get('etag');
  if (sha256 === generated.sha256) {
    matchedEtag = etag;
    return 'unchanged';
  }
  job?.span.setAttribute('hevy.spec_sha256', sha256);
  log.warn(`la spec publicada de hevy cambió (sha256 ${sha256}, etag ${etag ?? '—'}; generada ${generated.sha256}): regenera con pnpm --filter @jevi/api hevy:types`);
  return 'drift';
}
