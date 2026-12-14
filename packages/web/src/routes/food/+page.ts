// el día de ?date= (por defecto hoy en la zona del navegador) con sus comidas y las estimaciones de ia pendientes;
// DAY_DEPENDENCY lo recarga tras un cambio. sin consentimiento de salud, day y estimates null
import { isLocalDate } from '@jevi/contracts';
import { api, ifConsented } from '$lib/api';
import { DATE_PARAM, DAY_DEPENDENCY } from '$lib/paths';
import { today } from '$lib/nutrition';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ url, depends }) => {
  depends(DAY_DEPENDENCY);
  const param = url.searchParams.get(DATE_PARAM) ?? '';
  const date = isLocalDate(param) ? param : today();
  const [day, estimates] = await Promise.all([ifConsented(api.day(date)), ifConsented(api.mealEstimates(date))]);
  return { day, estimates: estimates?.estimates ?? null };
};
