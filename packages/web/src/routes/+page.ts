// hoy: la ingesta del día y los pesos recientes (el que cuenta cada día); sin consentimiento de salud, day null
import { api, ifConsented } from '$lib/api';
import { DAY_DEPENDENCY } from '$lib/paths';
import { today } from '$lib/nutrition';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ depends }) => {
  depends(DAY_DEPENDENCY);
  const loaded = await ifConsented(Promise.all([api.day(today()), api.weights()]));
  return loaded ? { day: loaded[0], weights: loaded[1].entries } : { day: null, weights: [] };
};
