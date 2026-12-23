// la semana de la url: sus métricas y sus entrenos, qué entrenos recientes tienen evaluación con ia y las propuestas de
// cambio de rutina; sin consentimiento de salud, bundle null
import { addDays } from '@jevi/contracts';
import { api, ifConsented } from '$lib/api';
import { METRICS_DEPENDENCY, metricsApi, shiftWeek, weekOf } from '$lib/metrics';
import { dateOfStart, localMidnight } from '$lib/nutrition';
import { startedWithin } from '$lib/training';
import type { PageLoad } from './$types';

const WEEK_LAST_DAY = 6;

export const load: PageLoad = async ({ parent, url, depends }) => {
  depends(METRICS_DEPENDENCY);
  const { hevy, demo } = await parent();
  const week = weekOf(url);
  const empty = { bundle: null, workouts: [], proposals: [], reviews: null, week };
  if (!hevy?.connection && !demo) return empty;
  const loaded = await ifConsented(
    Promise.all([metricsApi.week(week), api.hevyWorkouts(String(localMidnight(shiftWeek(week, 1)))), api.routineProposals(), api.workoutEvaluations()]),
  );
  if (!loaded) return empty;
  const [bundle, { workouts }, { proposals }, reviews] = loaded;
  return { bundle, workouts: startedWithin(workouts, week, addDays(week, WEEK_LAST_DAY), dateOfStart), proposals, reviews, week };
};
