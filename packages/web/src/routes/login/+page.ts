// con sesión, /login no pinta nada: directo a donde se iba
import { redirect } from '@sveltejs/kit';
import { safeOwnPath } from '@jevi/contracts';
import { HTTP_TEMPORARY_REDIRECT } from '$lib/constants';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent, url }) => {
  const { user } = await parent();
  if (user) redirect(HTTP_TEMPORARY_REDIRECT, safeOwnPath(url.searchParams.get('next'), location.origin));
};
