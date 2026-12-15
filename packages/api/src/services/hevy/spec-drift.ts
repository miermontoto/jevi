// aviso semanal de deriva de la spec de hevy: compara la publicada con la que generó openapi.d.ts (sha256 y etag de
// openapi.meta.json). solo avisa en el log: regenerar es `pnpm --filter @jevi/api hevy:types` y revisar el diff. si
// además cambiaron las claves del GET o del PUT de una rutina (lo que jevi escribe, routine-body.ts), lo dice aparte y
// cierra la escritura de rutinas (routineWritesBlocked)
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

// la última comprobación vio otra forma de rutina que la de routine-body.ts: no se escriben rutinas hasta regenerar
// los tipos (o hasta que una comprobación vuelve a coincidir). en memoria: el job la repite al arrancar
let routineShapeDrifted = false;
export const routineWritesBlocked = (): boolean => routineShapeDrifted;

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
  if (res.status === NOT_MODIFIED) {
    routineShapeDrifted = false;
    return 'unchanged';
  }
  if (res.status !== HTTP_STATUS.ok) throw new Error(`spec de hevy: http ${res.status}`);
  const raw = Buffer.from(await res.arrayBuffer());
  const sha256 = createHash('sha256').update(raw).digest('hex');
  const etag = res.headers.get('etag');
  if (sha256 === generated.sha256) {
    matchedEtag = etag;
    routineShapeDrifted = false;
    return 'unchanged';
  }
  job?.span.setAttribute('hevy.spec_sha256', sha256);
  log.warn(`la spec publicada de hevy cambió (sha256 ${sha256}, etag ${etag ?? '—'}; generada ${generated.sha256}): regenera con pnpm --filter @jevi/api hevy:types`);
  routineShapeDrifted = JSON.stringify(routineSpecKeysOf(parsed(raw))) !== ROUTINE_KEYS;
  if (!routineShapeDrifted) return 'drift';
  log.warn('la spec de hevy cambió el GET o el PUT de una rutina: escribir rutinas queda cerrado hasta revisar ROUTINE_SPEC_KEYS (routine-body.ts) y regenerar');
  return 'routine_put';
}
