// entrenos recientes de hevy (solo lectura) si hay conexión; sin ella la página invita a conectar
import { api } from '$lib/api';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent }) => {
  const { hevy } = await parent();
  return { workouts: hevy?.connection ? (await api.hevyWorkouts()).workouts : null };
};
