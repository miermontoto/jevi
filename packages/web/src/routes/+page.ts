// hoy: la ingesta del día y sus objetivos, la semana de entreno (con hevy conectado o en el escaparate), los pesos (el
// que cuenta cada día) y las comidas guardadas; sin consentimiento de salud, day null
import { api, ifConsented } from '$lib/api';
import { currentWeek, METRICS_DEPENDENCY, metricsApi } from '$lib/metrics';
import { DAY_DEPENDENCY } from '$lib/paths';
import { today } from '$lib/nutrition';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ depends, parent }) => {
  depends(DAY_DEPENDENCY, METRICS_DEPENDENCY);
  const { hevy, demo } = await parent();
  const trains = !!hevy?.connection || demo;
  const loaded = await ifConsented(
    Promise.all([api.day(today()), api.weights(), api.savedMeals(), metricsApi.week(currentWeek()), metricsApi.goal(), trains ? api.hevyWorkouts() : null]),
  );
  if (!loaded) return { day: null, weights: [], savedMeals: [], week: null, goal: null, workouts: null };
  const [day, weights, savedMeals, week, goal, workouts] = loaded;
  return { day, weights: weights.entries, savedMeals: savedMeals.meals, week, goal, workouts: workouts?.workouts ?? null };
};
