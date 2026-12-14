// el detalle de la petición de vincular (oauth-as): sin sesión, el layout ya mandó a /login con ?next de vuelta aquí;
// una de solo lectura no vincula y ni lo pide. una petición caducada o desconocida sale como null
import { RUNNER_PAGE_PARAM } from '@jevi/contracts';
import { api, ApiError } from '$lib/api';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent, url }) => {
  const { readonly } = await parent();
  const id = url.searchParams.get(RUNNER_PAGE_PARAM.request);
  if (readonly || !id) return { detail: null };
  const detail = await api.runnerRequest(id).catch((err: unknown) => {
    if (err instanceof ApiError) return null;
    throw err;
  });
  return { detail };
};
