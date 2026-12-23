// los entrenos del más reciente al más antiguo, desde el último o desde el día de la url, y cuáles de los recientes
// tienen evaluación con ia; sin consentimiento de salud, list null
import { addDays, isLocalDate } from '@jevi/contracts';
import { api, ifConsented } from '$lib/api';
import { localMidnight } from '$lib/nutrition';
import { DATE_PARAM } from '$lib/paths';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent, url }) => {
  const { hevy, demo } = await parent();
  const raw = url.searchParams.get(DATE_PARAM);
  const date = raw && isLocalDate(raw) ? raw : null;
  if (!hevy?.connection && !demo) return { list: null, reviews: null, date };
  const loaded = await ifConsented(Promise.all([api.hevyWorkouts(date ? String(localMidnight(addDays(date, 1))) : undefined), api.workoutEvaluations()]));
  return { list: loaded?.[0] ?? null, reviews: loaded?.[1] ?? null, date };
};
