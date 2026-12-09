// con sesión, /login no pinta nada: directo a donde se iba
import { redirect } from '@sveltejs/kit';
import { HTTP_TEMPORARY_REDIRECT } from '$lib/constants';
import { safeNext } from '$lib/paths';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent, url }) => {
  const { user } = await parent();
  if (user) redirect(HTTP_TEMPORARY_REDIRECT, safeNext(url.searchParams.get('next')));
};
