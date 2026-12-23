// los ejercicios del titular con su mejor 1rm estimado; sin consentimiento de salud, exercises null
import { ifConsented } from '$lib/api';
import { metricsApi } from '$lib/metrics';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent }) => {
  const { hevy, demo } = await parent();
  if (!hevy?.connection && !demo) return { exercises: null };
  return { exercises: (await ifConsented(metricsApi.exercises()))?.exercises ?? null };
};
