// trabajos de fondo de hevy: el sondeo (tick de 5 min con jitter; cada conexión decide si le toca) y el aviso
// semanal de deriva de la spec. sin hevy configurado, cada tick no hace nada
import { every } from '@platform/observability';
import { checkHevySpecDrift } from '../services/hevy/spec-drift.js';
import { pollHevy } from '../services/hevy/sync.js';
import { hevyAvailable } from '../services/hevy/tokens.js';
import { HEVY_POLL, HEVY_SPEC_CHECK_MS } from '../constants.js';

export function startHevyJobs(): () => void {
  const stops = [
    every(
      'hevy poll',
      HEVY_POLL.tickMs,
      async (job) => {
        await pollHevy(job);
        job.nextIn(HEVY_POLL.tickMs + Math.random() * HEVY_POLL.jitterMs);
      },
      { runAtStart: false },
    ),
    every('hevy spec drift', HEVY_SPEC_CHECK_MS, (job) => (hevyAvailable() ? checkHevySpecDrift(job) : undefined), { runAtStart: false }),
  ];
  return () => stops.forEach((stop) => stop());
}
