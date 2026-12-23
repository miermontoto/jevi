// un entreno por su id de la query: su bundle, sus datos de hevy (hora y enlace) y su evaluación con ia
import { error } from '@sveltejs/kit';
import { api, orNotFound } from '$lib/api';
import { HTTP_NOT_FOUND } from '$lib/constants';
import { metricsApi } from '$lib/metrics';
import { ID_PARAM } from '$lib/paths';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ url }) => {
  const id = url.searchParams.get(ID_PARAM);
  if (!id) error(HTTP_NOT_FOUND);
  const [bundle, { workouts }, reviews] = await orNotFound(Promise.all([metricsApi.workout(id), api.hevyWorkout(id), api.workoutEvaluations(id)]));
  const [workout] = workouts;
  if (!workout) error(HTTP_NOT_FOUND);
  return { fields: bundle.fields, workout, reviews };
};
