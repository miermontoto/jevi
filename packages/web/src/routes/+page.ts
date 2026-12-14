// hoy: la ingesta del día y los pesos recientes (el que cuenta cada día)
import { api } from '$lib/api';
import { DAY_DEPENDENCY } from '$lib/paths';
import { today } from '$lib/nutrition';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ depends }) => {
  depends(DAY_DEPENDENCY);
  const [day, weights] = await Promise.all([api.day(today()), api.weights()]);
  return { day, weights: weights.entries };
};
