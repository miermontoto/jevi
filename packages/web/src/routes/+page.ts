// hoy: la ingesta del día, los pesos recientes (el que cuenta cada día) y las comidas guardadas; sin consentimiento de
// salud, day null
import { api, ifConsented } from '$lib/api';
import { DAY_DEPENDENCY } from '$lib/paths';
import { today } from '$lib/nutrition';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ depends }) => {
  depends(DAY_DEPENDENCY);
  const loaded = await ifConsented(Promise.all([api.day(today()), api.weights(), api.savedMeals()]));
  return loaded ? { day: loaded[0], weights: loaded[1].entries, savedMeals: loaded[2].meals } : { day: null, weights: [], savedMeals: [] };
};
