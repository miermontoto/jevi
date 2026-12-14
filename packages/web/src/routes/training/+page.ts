// entrenos recientes de hevy (solo lectura) y las métricas de la semana de la url si hay conexión; sin ella la
// página invita a conectar
import { api, ifConsented } from '$lib/api';
import { loadGoal, METRICS_DEPENDENCY, metricsApi, weekOf } from '$lib/metrics';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent, url, depends }) => {
  depends(METRICS_DEPENDENCY);
  const { hevy } = await parent();
  const week = weekOf(url);
  if (!hevy?.connection) return { workouts: null, bundle: null, week };
  const [{ workouts }, bundle] = await Promise.all([api.hevyWorkouts(), ifConsented(metricsApi.week(week, loadGoal()))]);
  return { workouts, bundle, week };
};
