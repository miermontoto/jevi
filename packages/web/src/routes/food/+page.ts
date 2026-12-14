// el día de ?date= (por defecto hoy en la zona del navegador) con sus comidas; DAY_DEPENDENCY lo recarga tras un cambio.
// sin consentimiento de salud, day null
import { isLocalDate } from '@jevi/contracts';
import { api, ifConsented } from '$lib/api';
import { DATE_PARAM, DAY_DEPENDENCY } from '$lib/paths';
import { today } from '$lib/nutrition';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ url, depends }) => {
  depends(DAY_DEPENDENCY);
  const param = url.searchParams.get(DATE_PARAM) ?? '';
  const date = isLocalDate(param) ? param : today();
  return { day: await ifConsented(api.day(date)) };
};
