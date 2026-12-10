// cliente tipado de la api de jevi sobre el transporte compartido de @platform/ui
import { createHttp } from '@platform/ui/http';
import type { ConsentRequest, ConsentWithdrawRequest, HevyStatusResponse, HevyWorkoutsResponse, MeResponse, PrefsPatch, SessionsResponse } from '@jevi/contracts';

export { ApiError } from '@platform/ui/http';

// vacía en web (mismo origen); el dominio público en los builds nativos
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? '';
const { get, post, patch } = createHttp({ base: API_BASE });

export const api = {
  me: () => get<MeResponse>('/api/me'),
  updatePrefs: (prefs: PrefsPatch) => patch<MeResponse>('/api/me', prefs),
  sessions: () => get<SessionsResponse>('/api/sessions'),
  logoutOtherSessions: () => post<{ deleted: number }>('/api/sessions/logout-others'),
  logout: () => post<void>('/api/auth/logout'),
  grantConsent: (consent: ConsentRequest) => post<void>('/api/consents', consent),
  withdrawConsent: (request: ConsentWithdrawRequest) => post<void>('/api/consents/withdraw', request),
  hevy: () => get<HevyStatusResponse>('/api/hevy'),
  hevyWorkouts: () => get<HevyWorkoutsResponse>('/api/hevy/workouts'),
  disconnectHevy: () => post<void>('/api/hevy/disconnect'),
};
