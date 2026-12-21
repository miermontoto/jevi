// entrenos recientes de hevy (solo lectura) con su evaluación con ia, las propuestas de cambio de rutina y las
// métricas de la semana de la url si hay conexión (o es el escaparate, con su entreno sintético); sin ella la página
// invita a conectar
import { api, ifConsented } from '$lib/api';
import { METRICS_DEPENDENCY, metricsApi, weekOf } from '$lib/metrics';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent, url, depends }) => {
  depends(METRICS_DEPENDENCY);
  const { hevy, demo } = await parent();
  const week = weekOf(url);
  if (!hevy?.connection && !demo) return { workouts: null, bundle: null, proposals: [], reviews: null, week };
  const [{ workouts }, bundle, routines, reviews] = await Promise.all([
    api.hevyWorkouts(),
    ifConsented(metricsApi.week(week)),
    ifConsented(api.routineProposals()),
    ifConsented(api.workoutEvaluations()),
  ]);
  return { workouts, bundle, proposals: routines?.proposals ?? [], reviews, week };
};
