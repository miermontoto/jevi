// entrenos recientes de hevy (solo lectura), las propuestas de cambio de rutina y las métricas de la semana de la url
// si hay conexión; sin ella la página invita a conectar
import { api, ifConsented } from '$lib/api';
import { METRICS_DEPENDENCY, metricsApi, weekOf } from '$lib/metrics';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent, url, depends }) => {
  depends(METRICS_DEPENDENCY);
  const { hevy } = await parent();
  const week = weekOf(url);
  if (!hevy?.connection) return { workouts: null, bundle: null, proposals: [], week };
  const [{ workouts }, bundle, routines] = await Promise.all([api.hevyWorkouts(), ifConsented(metricsApi.week(week)), ifConsented(api.routineProposals())]);
  return { workouts, bundle, proposals: routines?.proposals ?? [], week };
};
