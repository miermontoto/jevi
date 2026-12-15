// trabajo de fondo de los agentes: al arrancar cancela los runs sin el consentimiento que pide su clase (uno caducado
// por versión no pasó por ningún retiro); cada minuto, el barrido del kit (latidos, colas caducadas, preguntas y la
// retención de runs con su feed), el de oauth-as (codes, tokens y clientes dcr sin usar) y la retención de jevi (lo que
// vio o respondió cada run, las propuestas de comida sin tocar, las fotos y sus blobs huérfanos)
import { createLogger, every } from '@platform/observability';
import { pruneAgentRunRows } from '../queries/agent.js';
import { expireStaleMealEstimates } from '../queries/meal-estimates.js';
import { mealPhotos } from '../services/agent/photos.js';
import { cancelUnconsentedRuns } from '../services/agent/revoke.js';
import { runnerHost, runnerOAuth } from '../services/agent/runner.js';
import { AGENT_RUN_RETENTION_MS, AGENT_SWEEP_INTERVAL_MS, MEAL_ESTIMATE_STALE_MS } from '../constants.js';

const log = createLogger('agents');

export function startAgentJobs(): () => void {
  const canceled = cancelUnconsentedRuns();
  if (canceled > 0) log.info(`${canceled} runs sin el consentimiento que piden, cancelados al arrancar`);
  return every('sweep agent runs', AGENT_SWEEP_INTERVAL_MS, async () => {
    const now = Date.now();
    runnerHost.sweep(now);
    runnerOAuth.sweep();
    pruneAgentRunRows(new Date(now - AGENT_RUN_RETENTION_MS));
    expireStaleMealEstimates(new Date(now - MEAL_ESTIMATE_STALE_MS), new Date(now));
    await mealPhotos().sweep(now);
  });
}
