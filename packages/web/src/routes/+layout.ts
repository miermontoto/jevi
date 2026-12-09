// spa pura (sin ssr ni prerender): la api la sirve con fallback 200.html. el titular llega a todas las páginas
// como data.user; sin sesión solo se ven las páginas públicas y el resto manda a /login
import { redirect } from '@sveltejs/kit';
import { api, ApiError } from '$lib/api';
import { seedPrefs } from '$lib/i18n';
import { HTTP_TEMPORARY_REDIRECT, HTTP_UNAUTHORIZED } from '$lib/constants';
import { LOGIN_PATH, PUBLIC_PATHS } from '$lib/paths';
import type { LayoutLoad } from './$types';

export const ssr = false;
export const prerender = false;

export const load: LayoutLoad = async ({ url }) => {
  const isPublic = PUBLIC_PATHS.has(url.pathname);
  const me = await api.me().catch((err: unknown) => {
    if (isPublic || (err instanceof ApiError && err.status === HTTP_UNAUTHORIZED)) return null;
    throw err;
  });
  if (!me && !isPublic) redirect(HTTP_TEMPORARY_REDIRECT, `${LOGIN_PATH}?next=${encodeURIComponent(url.pathname + url.search)}`);
  if (me) seedPrefs(me);
  return { user: me?.user ?? null, readonly: me?.readonly ?? false };
};
