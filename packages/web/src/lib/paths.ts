// rutas de la spa y de la api que la web enlaza
import { RUNNER_PAGES } from '@jevi/contracts';

export const HOME_PATH = '/';
export const FOOD_PATH = '/food';
export const RECIPES_PATH = '/food/recipes';
export const TRAINING_PATH = '/training';
export const WORKOUTS_PATH = '/training/workouts';
export const EXERCISES_PATH = '/training/exercises';
// un entreno o un ejercicio: su id de hevy va en la query, nunca en la ruta (el access log registra rutas)
const WORKOUT_PATH = '/training/workout';
const EXERCISE_PATH = '/training/exercise';
export const ID_PARAM = 'id';
export const workoutHref = (id: string): string => `${WORKOUT_PATH}?${ID_PARAM}=${encodeURIComponent(id)}`;
export const exerciseHref = (id: string): string => `${EXERCISE_PATH}?${ID_PARAM}=${encodeURIComponent(id)}`;
export const REVIEWS_PATH = '/reviews';
export const SETTINGS_PATH = '/settings';
export const SESSIONS_PATH = '/settings/sessions';
export const HEVY_SETTINGS_PATH = '/settings/hevy';
export const AGENT_SETTINGS_PATH = '/settings/agent';
export const LOGIN_PATH = '/login';
// tras borrar la cuenta, login lo confirma
export const ACCOUNT_DELETED_PARAM = 'deleted';
export const PRIVACY_PATH = '/privacy';
export const TERMS_PATH = '/terms';
export const LICENCES_PATH = '/licences';
export const LEGAL_NOTICE_PATH = '/aviso-legal';
export const OIDC_LOGIN_PATH = '/api/auth/oidc/login';
// navegación completa (no de la spa): la api redirige a hevy y el callback vuelve a HEVY_SETTINGS_PATH
export const HEVY_START_PATH = '/api/hevy/oauth/start';
export const SW_PATH = '/sw.js';
// día de /food (yyyy-mm-dd), hasta el que llega /training/workouts, y la dependencia que recarga el día y el peso tras un cambio
export const DATE_PARAM = 'date';
// /food con el alta ya abierta
export const ADD_PARAM = 'add';
export const DAY_DEPENDENCY = 'jevi:day';
// el estado de los agentes (máquinas y avisos de vinculación) que carga el layout raíz
export const AGENT_DEPENDENCY = 'jevi:agent';

// el vínculo de un runner (oauth-as en la api): el detalle de una petición de /authorize y la decisión
export const OAUTH_REQUEST_PATH = '/oauth/authorize/requests';
export const OAUTH_DECISION_PATH = '/oauth/authorize/decision';

// visibles sin sesión y sin la barra de pestañas (las stores exigen privacidad accesible sin cuenta); la página del
// code del runner solo enseña lo que trae su url
export const PUBLIC_PATHS: ReadonlySet<string> = new Set([LOGIN_PATH, PRIVACY_PATH, TERMS_PATH, LEGAL_NOTICE_PATH, LICENCES_PATH, RUNNER_PAGES.code]);
// sin la barra de pestañas: las públicas y el consent de un runner (con sesión)
export const BARE_PATHS: ReadonlySet<string> = new Set([...PUBLIC_PATHS, RUNNER_PAGES.consent]);
