// spa pura (sin ssr ni prerender): la api la sirve con fallback 200.html. el titular llega a todas las páginas
// como data.user y el estado de hevy como data.hevy (el aviso de reconectar y sus pantallas); sin sesión solo se
// ven las páginas públicas y el resto manda a /login
import { redirect } from '@sveltejs/kit';
import { api, ApiError } from '$lib/api';
import { seedPrefs } from '$lib/i18n';
import { HTTP_TEMPORARY_REDIRECT, HTTP_UNAUTHORIZED } from '$lib/constants';
import { LOGIN_PATH, PUBLIC_PATHS } from '$lib/paths';
import type { LayoutLoad } from './$types';

export const ssr = false;
export const prerender = false;

const unauthorized = (err: unknown) => err instanceof ApiError && err.status === HTTP_UNAUTHORIZED;

export const load: LayoutLoad = async ({ url }) => {
  const isPublic = PUBLIC_PATHS.has(url.pathname);
  const [me, hevy] = await Promise.all([
    api.me().catch((err: unknown) => {
      if (isPublic || unauthorized(err)) return null;
      throw err;
    }),
    // el estado de hevy nunca tumba la app: sin él no hay aviso
    isPublic
      ? null
      : api.hevy().catch((err: unknown) => {
          if (!unauthorized(err)) console.error('[hevy] estado no disponible:', err);
          return null;
        }),
  ]);
  if (!me && !isPublic) redirect(HTTP_TEMPORARY_REDIRECT, `${LOGIN_PATH}?next=${encodeURIComponent(url.pathname + url.search)}`);
  if (me) seedPrefs(me);
  return { user: me?.user ?? null, readonly: me?.readonly ?? false, hevy };
};
