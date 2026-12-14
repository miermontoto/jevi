// rutas de la spa y de la api que la web enlaza
export const HOME_PATH = '/';
export const FOOD_PATH = '/food';
export const TRAINING_PATH = '/training';
export const REVIEWS_PATH = '/reviews';
export const SETTINGS_PATH = '/settings';
export const SESSIONS_PATH = '/settings/sessions';
export const HEVY_SETTINGS_PATH = '/settings/hevy';
export const AGENT_SETTINGS_PATH = '/settings/agent';
export const LOGIN_PATH = '/login';
export const PRIVACY_PATH = '/privacy';
export const TERMS_PATH = '/terms';
export const OIDC_LOGIN_PATH = '/api/auth/oidc/login';
// navegación completa (no de la spa): la api redirige a hevy y el callback vuelve a HEVY_SETTINGS_PATH
export const HEVY_START_PATH = '/api/hevy/oauth/start';
export const SW_PATH = '/sw.js';
// día de /food (yyyy-mm-dd) y la dependencia que recarga el día y el peso tras un cambio
export const DATE_PARAM = 'date';
export const DAY_DEPENDENCY = 'jevi:day';
// el estado de los agentes (máquinas y avisos de vinculación) que carga el layout raíz
export const AGENT_DEPENDENCY = 'jevi:agent';

// visibles sin sesión y sin la barra de pestañas (las stores exigen privacidad accesible sin cuenta)
export const PUBLIC_PATHS: ReadonlySet<string> = new Set([LOGIN_PATH, PRIVACY_PATH, TERMS_PATH]);
