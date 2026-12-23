// un ejercicio por su id de la query, con toda su historia
import { error } from '@sveltejs/kit';
import { orNotFound } from '$lib/api';
import { HTTP_NOT_FOUND } from '$lib/constants';
import { metricsApi } from '$lib/metrics';
import { ID_PARAM } from '$lib/paths';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ url }) => {
  const id = url.searchParams.get(ID_PARAM);
  if (!id) error(HTTP_NOT_FOUND);
  return { exercise: await orNotFound(metricsApi.exercise(id)) };
};
