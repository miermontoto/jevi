// trabajo de fondo de open food facts: las búsquedas pendientes (cupo lleno u off caído) se reintentan en cada tick
import { every } from '@platform/observability';
import { drainOffLookups } from '../services/off.js';
import { OFF_PENDING } from '../constants.js';

export const startOffJobs = (): (() => void) => every('off pending', OFF_PENDING.tickMs, drainOffLookups, { runAtStart: false });
