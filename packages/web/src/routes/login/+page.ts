// con sesión, /login no pinta nada: directo a donde se iba. sin ella, si el escaparate está abierto (su botón)
import { redirect } from '@sveltejs/kit';
import { safeOwnPath } from '@jevi/contracts';
import { api } from '$lib/api';
import { HTTP_TEMPORARY_REDIRECT } from '$lib/constants';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent, url }) => {
  const { user } = await parent();
  if (user) redirect(HTTP_TEMPORARY_REDIRECT, safeOwnPath(url.searchParams.get('next'), location.origin));
  const demo = await api.demo().catch((err: unknown) => {
    console.error('[login] estado de la demo no disponible:', err);
    return null;
  });
  return { demo: demo?.available ?? false };
};
