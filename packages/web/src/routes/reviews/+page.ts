// revisión semanal de la semana de la url: su bundle con el objetivo de este navegador y el perfil corporal; sin el
// consentimiento de salud, bundle null y la pantalla lo pide
import { ifConsented } from '$lib/api';
import { loadGoal, METRICS_DEPENDENCY, metricsApi, weekOf } from '$lib/metrics';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ url, depends }) => {
  depends(METRICS_DEPENDENCY);
  const week = weekOf(url);
  const goal = loadGoal();
  const loaded = await ifConsented(Promise.all([metricsApi.week(week, goal), metricsApi.profile()]));
  return { week, goal, bundle: loaded?.[0] ?? null, profile: loaded?.[1] ?? null };
};
