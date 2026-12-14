// revisión semanal de la semana de la url: el objetivo del servidor (antes, el que guardó este navegador se sube una
// vez) y luego su bundle, el perfil corporal y el estado de la revisión con ia; sin el consentimiento de salud, todo
// null y la pantalla lo pide
import { api, ifConsented } from '$lib/api';
import { loadGoal, METRICS_DEPENDENCY, metricsApi, weekOf } from '$lib/metrics';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ url, depends }) => {
  depends(METRICS_DEPENDENCY);
  const week = weekOf(url);
  const goal = await ifConsented(loadGoal());
  const loaded = goal && (await ifConsented(Promise.all([metricsApi.week(week), metricsApi.profile(), api.weekly(week)])));
  return { week, goal, bundle: loaded?.[0] ?? null, profile: loaded?.[1] ?? null, weekly: loaded?.[2] ?? null };
};
