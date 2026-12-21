// spa pura (sin ssr ni prerender): la api la sirve con fallback 200.html. el titular llega a todas las páginas
// como data.user (con data.termsStatus: el layout pide aceptar los términos; data.demo si es la cuenta del escaparate), el estado de hevy como data.hevy (el aviso de reconectar y sus pantallas) y el de los agentes como
// data.agent (el aviso de cada vinculación nueva y el asistente); sin sesión solo se ven las páginas públicas y el
// resto manda a /login
import { redirect } from '@sveltejs/kit';
import { api, ApiError } from '$lib/api';
import { seedPrefs } from '$lib/i18n';
import { HTTP_TEMPORARY_REDIRECT, HTTP_UNAUTHORIZED } from '$lib/constants';
import { AGENT_DEPENDENCY, LOGIN_PATH, PUBLIC_PATHS } from '$lib/paths';
import type { LayoutLoad } from './$types';

export const ssr = false;
export const prerender = false;

const unauthorized = (err: unknown) => err instanceof ApiError && err.status === HTTP_UNAUTHORIZED;

// un estado secundario que falla no tumba la app: sin él no hay aviso
const optional = <T>(what: string, request: Promise<T>): Promise<T | null> =>
  request.catch((err: unknown) => {
    if (!unauthorized(err)) console.error(`[${what}] estado no disponible:`, err);
    return null;
  });

export const load: LayoutLoad = async ({ url, depends }) => {
  depends(AGENT_DEPENDENCY);
  const isPublic = PUBLIC_PATHS.has(url.pathname);
  const [me, hevy, agent] = await Promise.all([
    api.me().catch((err: unknown) => {
      if (isPublic || unauthorized(err)) return null;
      throw err;
    }),
    isPublic ? null : optional('hevy', api.hevy()),
    isPublic ? null : optional('agent', api.agent()),
  ]);
  if (!me && !isPublic) redirect(HTTP_TEMPORARY_REDIRECT, `${LOGIN_PATH}?next=${encodeURIComponent(url.pathname + url.search)}`);
  if (me) seedPrefs(me);
  return { user: me?.user ?? null, readonly: me?.readonly ?? false, demo: me?.demo ?? false, termsStatus: me?.termsStatus ?? null, hevy, agent };
};
