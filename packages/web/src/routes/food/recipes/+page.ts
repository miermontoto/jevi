// las recetas del titular; sin consentimiento de salud, null
import { api, ifConsented } from '$lib/api';
import type { PageLoad } from './$types';

export const load: PageLoad = async () => ({ recipes: (await ifConsented(api.recipes()))?.recipes ?? null });
