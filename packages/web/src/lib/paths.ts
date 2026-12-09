// rutas de la spa y de la api que la web enlaza
export const HOME_PATH = '/';
export const FOOD_PATH = '/food';
export const TRAINING_PATH = '/training';
export const REVIEWS_PATH = '/reviews';
export const SETTINGS_PATH = '/settings';
export const SESSIONS_PATH = '/settings/sessions';
export const LOGIN_PATH = '/login';
export const PRIVACY_PATH = '/privacy';
export const TERMS_PATH = '/terms';
export const OIDC_LOGIN_PATH = '/api/auth/oidc/login';
export const SW_PATH = '/sw.js';

// visibles sin sesión y sin la barra de pestañas (las stores exigen privacidad accesible sin cuenta)
export const PUBLIC_PATHS: ReadonlySet<string> = new Set([LOGIN_PATH, PRIVACY_PATH, TERMS_PATH]);

// path propio: ni protocol-relative (//) ni con barra invertida (/\), que el navegador trata como //
const OWN_PATH_RE = /^\/(?![/\\])/;
export const safeNext = (value: string | null): string => (value && OWN_PATH_RE.test(value) ? value : HOME_PATH);
