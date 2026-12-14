// la petición fija de la revisión semanal: cada media hora mira quién llegó ya al lunes a las 06:00 de su zona (bajo
// HEVY_AI_APPROVAL on_demand no programa nada: solo el botón). la evaluación es idempotente por titular y semana
import { createLogger, every } from '@platform/observability';
import { scheduleWeeklyEvaluations } from '../services/agent/weekly.js';
import { WEEKLY } from '../constants.js';

const log = createLogger('weekly');

export const startWeeklyJobs = (): (() => void) =>
  every('weekly evaluations', WEEKLY.tickMs, () => {
    const requested = scheduleWeeklyEvaluations(Date.now());
    if (requested > 0) log.info(`${requested} revisiones semanales en marcha`);
  });
