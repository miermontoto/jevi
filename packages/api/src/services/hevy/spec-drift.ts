// aviso semanal de deriva de la spec de hevy: compara la publicada con la que generó openapi.d.ts (sha256 y etag de
// openapi.meta.json). solo avisa en el log: regenerar es `pnpm --filter @jevi/api hevy:types` y revisar el diff. si
// además cambiaron las claves del GET o del PUT de una rutina (lo que jevi escribe, routine-body.ts), lo dice aparte
import { createHash } from 'node:crypto';
import { createLogger, type JobContext } from '@platform/observability';
import { HEVY_REQUEST_TIMEOUT_MS, HEVY_SPEC_URL, HTTP_STATUS } from '../../constants.js';
import generated from './openapi.meta.json' with { type: 'json' };
import { ROUTINE_SPEC_KEYS, routineSpecKeysOf } from './routine-body.js';

const log = createLogger('hevy');
const NOT_MODIFIED = 304;
const sortedKeys = (keys: Readonly<Record<string, readonly string[]>>) => Object.fromEntries(Object.entries(keys).map(([level, list]) => [level, [...list].sort()]));
// las claves con las que se escribió routine-body.ts, en el orden en que las devuelve routineSpecKeysOf
const ROUTINE_KEYS = JSON.stringify({ get: sortedKeys(ROUTINE_SPEC_KEYS.get), put: sortedKeys(ROUTINE_SPEC_KEYS.put) });

// etag de la última copia que coincidió con la generada: con él, una semana sin cambios es un 304 sin cuerpo
let matchedEtag: string | null = generated.etag;

// routine_put: la deriva toca la forma de la rutina que jevi escribe
export type SpecDrift = 'unchanged' | 'drift' | 'routine_put';

const parsed = (raw: Buffer): unknown => {
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    return null;
  }
};

export async function checkHevySpecDrift(job?: JobContext): Promise<SpecDrift> {
  const res = await fetch(HEVY_SPEC_URL, {
    headers: matchedEtag ? { 'if-none-match': matchedEtag } : {},
    signal: AbortSignal.timeout(HEVY_REQUEST_TIMEOUT_MS),
  });
  if (res.status === NOT_MODIFIED) return 'unchanged';
  if (res.status !== HTTP_STATUS.ok) throw new Error(`spec de hevy: http ${res.status}`);
  const raw = Buffer.from(await res.arrayBuffer());
  const sha256 = createHash('sha256').update(raw).digest('hex');
  const etag = res.headers.get('etag');
  if (sha256 === generated.sha256) {
    matchedEtag = etag;
    return 'unchanged';
  }
  job?.span.setAttribute('hevy.spec_sha256', sha256);
  log.warn(`la spec publicada de hevy cambió (sha256 ${sha256}, etag ${etag ?? '—'}; generada ${generated.sha256}): regenera con pnpm --filter @jevi/api hevy:types`);
  if (JSON.stringify(routineSpecKeysOf(parsed(raw))) === ROUTINE_KEYS) return 'drift';
  log.warn('la spec de hevy cambió el GET o el PUT de una rutina: revisa ROUTINE_SPEC_KEYS (routine-body.ts) antes de volver a escribir rutinas');
  return 'routine_put';
}
