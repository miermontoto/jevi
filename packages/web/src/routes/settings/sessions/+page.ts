// las sesiones del titular; las del escaparate son de otros visitantes y no se listan
import { api } from '$lib/api';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent }) => ((await parent()).demo ? { sessions: null } : api.sessions());
