// cliente tipado de la api de jevi sobre el transporte compartido de @platform/ui
import { createHttp } from '@platform/ui/http';
import type { MeResponse, PrefsPatch, SessionsResponse } from '@jevi/contracts';

export { ApiError } from '@platform/ui/http';

// vacía en web (mismo origen); el dominio público en los builds nativos
const { get, post, patch } = createHttp({ base: import.meta.env.VITE_API_BASE ?? '' });

export const api = {
  me: () => get<MeResponse>('/api/me'),
  updatePrefs: (prefs: PrefsPatch) => patch<MeResponse>('/api/me', prefs),
  sessions: () => get<SessionsResponse>('/api/sessions'),
  logoutOtherSessions: () => post<{ deleted: number }>('/api/sessions/logout-others'),
  logout: () => post<void>('/api/auth/logout'),
};
