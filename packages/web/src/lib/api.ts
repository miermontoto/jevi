// cliente tipado de la api de jevi sobre el transporte compartido de @platform/ui
import { error } from '@sveltejs/kit';
import { ApiError, createHttp } from '@platform/ui/http';
import { CONSENT_ERROR, DEMO_PATHS, HEVY_WORKOUTS_QUERY, MEAL_PHOTO_FIELD, WEEKLY_QUERY, WORKOUT_EVALUATIONS_QUERY, type MealPhotoEstimateFields } from '@jevi/contracts';
import { HTTP_NOT_FOUND } from '$lib/constants';
import { OAUTH_DECISION_PATH, OAUTH_REQUEST_PATH } from '$lib/paths';
import type { RunnerConsentDetail, RunnerDecision } from '$lib/runner';
import type {
  AccountDeleteRequest,
  AccountDeleteStatus,
  AgentRunFeed,
  AgentStatusResponse,
  BarcodeResponse,
  ConsentRequest,
  ConsentTextKind,
  ConsentTextResponse,
  ConsentWithdrawRequest,
  DemoStatusResponse,
  DayCompleteness,
  DayLogResponse,
  FoodDetail,
  FoodRef,
  FoodSearchResponse,
  HevyStatusResponse,
  HevyWorkoutsResponse,
  Locale,
  MealCreateRequest,
  MealEstimateConfirm,
  MealEstimateRequest,
  MealEstimatesResponse,
  MealEstimateView,
  MealItemView,
  MealTextResponse,
  MeResponse,
  PrefsPatch,
  Recipe,
  RecipeInput,
  RecipesResponse,
  RoutineProposalDecision,
  RoutineProposalsResponse,
  RoutineProposalView,
  SavedMeal,
  SavedMealCreateRequest,
  SavedMealLogRequest,
  SavedMealsResponse,
  SessionsResponse,
  SimulatedBackend,
  UserFood,
  UserFoodInput,
  GoalResponse,
  WeeklyEvaluationView,
  WeeklyProposalDecision,
  WeeklyStatusResponse,
  WeightRequest,
  WeightsResponse,
  WorkoutEvaluationsResponse,
  WorkoutEvaluationView,
} from '@jevi/contracts';

export { ApiError };

// vacía en web (mismo origen); el dominio público en los builds nativos
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? '';
const { get, post, put, patch, del } = createHttp({ base: API_BASE });
const query = (params: Record<string, string>) => new URLSearchParams(params).toString();
const EXPORT_FILE_RE = /filename="([^"]+)"/;
const EXPORT_FILE_FALLBACK = 'jevi-export.json';

export const api = {
  me: () => get<MeResponse>('/api/me'),
  updatePrefs: (prefs: PrefsPatch) => patch<MeResponse>('/api/me', prefs),
  sessions: () => get<SessionsResponse>('/api/sessions'),
  logoutOtherSessions: () => post<{ deleted: number }>('/api/sessions/logout-others'),
  logout: () => post<void>('/api/auth/logout'),
  demo: () => get<DemoStatusResponse>(DEMO_PATHS.status),
  startDemo: () => post<void>(DEMO_PATHS.session),
  consentText: (kind: ConsentTextKind, locale: Locale) => get<ConsentTextResponse>(`/api/consents/text?${query({ kind, locale })}`),
  grantConsent: (consent: ConsentRequest) => post<void>('/api/consents', consent),
  exportAccount,
  // si borrar pide antes el step-up (un login reciente en mier id)
  deleteStatus: () => get<AccountDeleteStatus>('/api/account/delete'),
  deleteAccount: (request: AccountDeleteRequest) => post<void>('/api/account/delete', request),
  withdrawConsent: (request: ConsentWithdrawRequest) => post<void>('/api/consents/withdraw', request),
  hevy: () => get<HevyStatusResponse>('/api/hevy'),
  // los más recientes, o los anteriores al cursor
  hevyWorkouts: (before?: string) => get<HevyWorkoutsResponse>(`/api/hevy/workouts${before ? `?${new URLSearchParams({ [HEVY_WORKOUTS_QUERY.before]: before })}` : ''}`),
  hevyWorkout: (id: string) => get<HevyWorkoutsResponse>(`/api/hevy/workouts?${new URLSearchParams({ [HEVY_WORKOUTS_QUERY.id]: id })}`),
  disconnectHevy: () => post<void>('/api/hevy/disconnect'),
  // lo que identifica un alimento va en la query: el access log de la api registra el path
  searchFoods: (q: string) => get<FoodSearchResponse>(`/api/foods/search?${query({ q })}`),
  food: (ref: FoodRef) => get<FoodDetail>(`/api/foods/item?${query({ ref })}`),
  barcode: (ean: string) => get<BarcodeResponse>(`/api/foods/barcode?${query({ ean })}`),
  createUserFood: (food: UserFoodInput) => post<UserFood>('/api/foods/mine', food),
  day: (date: string) => get<DayLogResponse>(`/api/days/${date}`),
  setCompleteness: (date: string, completeness: DayCompleteness) => put<DayLogResponse>(`/api/days/${date}/completeness`, { completeness }),
  logMeal: (meal: MealCreateRequest) => post<DayLogResponse>('/api/meals', meal),
  // el texto va en el cuerpo: ni en la url ni en un log
  parseMealText: (text: string) => post<MealTextResponse>('/api/meals/parse', { text }),
  recipes: () => get<RecipesResponse>('/api/recipes'),
  createRecipe: (recipe: RecipeInput) => post<Recipe>('/api/recipes', recipe),
  updateRecipe: (id: number, recipe: RecipeInput) => put<Recipe>(`/api/recipes/${id}`, recipe),
  deleteRecipe: (id: number) => del<void>(`/api/recipes/${id}`),
  savedMeals: () => get<SavedMealsResponse>('/api/saved-meals'),
  saveMeal: (request: SavedMealCreateRequest) => post<SavedMeal>('/api/saved-meals', request),
  deleteSavedMeal: (id: number) => del<void>(`/api/saved-meals/${id}`),
  logSavedMeal: (id: number, request: SavedMealLogRequest) => post<DayLogResponse>(`/api/saved-meals/${id}/log`, request),
  setItemGrams: (id: number, grams: number) => patch<MealItemView>(`/api/meal-items/${id}`, { grams }),
  removeItem: (id: number) => del<void>(`/api/meal-items/${id}`),
  weights: () => get<WeightsResponse>('/api/weights'),
  setWeight: (date: string, weight: WeightRequest) => put<void>(`/api/weights/${date}`, weight),
  removeWeight: (date: string) => del<void>(`/api/weights/${date}`),
  agent: () => get<AgentStatusResponse>('/api/agent'),
  confirmMachine: (id: number) => post<AgentStatusResponse>(`/api/agent/machines/${id}/confirm`),
  unpairMachine: (id: number) => del<AgentStatusResponse>(`/api/agent/machines/${id}`),
  dismissPairingNotice: (id: number) => post<AgentStatusResponse>(`/api/agent/notices/${id}/dismiss`),
  pingAgent: () => post<AgentStatusResponse>('/api/agent/ping'),
  simulatePairing: (backend: SimulatedBackend) => post<AgentStatusResponse>('/api/agent/simulate', { backend }),
  mealEstimates: (date: string) => get<MealEstimatesResponse>(`/api/meal-estimates?${query({ date })}`),
  requestMealEstimate: (request: MealEstimateRequest) => post<MealEstimateView>('/api/meal-estimates', request),
  confirmMealEstimate: (id: number, body: MealEstimateConfirm) => post<DayLogResponse>(`/api/meal-estimates/${id}/confirm`, body),
  discardMealEstimate: (id: number) => post<void>(`/api/meal-estimates/${id}/discard`),
  requestMealPhotoEstimate,
  weekly: (week: string) => get<WeeklyStatusResponse>(`/api/weekly?${query({ [WEEKLY_QUERY.week]: week })}`),
  requestWeekly: (weekStart: string) => post<WeeklyEvaluationView>('/api/weekly', { weekStart }),
  setWeeklyStanding: (enabled: boolean) => put<void>('/api/weekly/standing', { enabled }),
  reportWeekly: (id: number) => post<void>(`/api/weekly/${id}/report`),
  // la versión vista: si cambió (el agente la sustituyó), 409
  confirmWeeklyProposal: (id: number, decision: WeeklyProposalDecision) => post<GoalResponse>(`/api/weekly/proposals/${id}/confirm`, decision),
  dismissWeeklyProposal: (id: number, decision: WeeklyProposalDecision) => post<GoalResponse>(`/api/weekly/proposals/${id}/dismiss`, decision),
  // las de los entrenos recientes, o la de uno
  workoutEvaluations: (workoutId?: string) =>
    get<WorkoutEvaluationsResponse>(`/api/workouts/evaluations${workoutId ? `?${new URLSearchParams({ [WORKOUT_EVALUATIONS_QUERY.workout]: workoutId })}` : ''}`),
  // el id de hevy va en el cuerpo, nunca en la ruta
  requestWorkoutEvaluation: (workoutId: string) => post<WorkoutEvaluationView>('/api/workouts/evaluations', { workoutId }),
  setWorkoutStanding: (enabled: boolean) => put<void>('/api/workouts/standing', { enabled }),
  reportWorkoutEvaluation: (id: number) => post<void>(`/api/workouts/evaluations/${id}/report`),
  answerAgentQuestion: (id: number, answer: string) => post<void>(`/api/agent/questions/${id}/answer`, { answer }),
  // informar de una pregunta cancela su run
  reportAgentQuestion: (id: number) => post<void>(`/api/agent/questions/${id}/report`),
  agentRunFeed: (runId: number) => get<AgentRunFeed>(`/api/agent/runs/${runId}/feed`),
  routineProposals: () => get<RoutineProposalsResponse>('/api/routines/proposals'),
  // aplicar la escribe en hevy; la versión vista: si cambió, 409
  applyRoutineProposal: (id: number, decision: RoutineProposalDecision) => post<RoutineProposalView>(`/api/routines/proposals/${id}/apply`, decision),
  dismissRoutineProposal: (id: number, decision: RoutineProposalDecision) => post<RoutineProposalView>(`/api/routines/proposals/${id}/dismiss`, decision),
  runnerRequest: (id: string) => get<RunnerConsentDetail>(`${OAUTH_REQUEST_PATH}/${encodeURIComponent(id)}`),
  runnerDecision: (decision: RunnerDecision) => post<{ redirectTo: string }>(OAUTH_DECISION_PATH, decision),
};

// multipart (el transporte compartido solo manda json): los campos y la foto ya re-codificada
async function requestMealPhotoEstimate(fields: MealPhotoEstimateFields, photo: Blob): Promise<MealEstimateView> {
  const form = new FormData();
  Object.entries(fields)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .forEach(([name, value]) => form.set(name, value));
  form.set(MEAL_PHOTO_FIELD, photo);
  const res = await fetch(`${API_BASE}/api/meal-estimates/photo`, { method: 'POST', credentials: 'include', body: form });
  if (!res.ok) throw new ApiError(await res.text(), res.status);
  return (await res.json()) as MealEstimateView;
}

// la exportación entera (export/1) como descarga, con el nombre que manda la api
async function exportAccount(): Promise<void> {
  const res = await fetch(`${API_BASE}/api/account/export`, { credentials: 'include' });
  if (!res.ok) throw new ApiError(await res.text(), res.status);
  const url = URL.createObjectURL(await res.blob());
  const link = Object.assign(document.createElement('a'), { href: url, download: EXPORT_FILE_RE.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? EXPORT_FILE_FALLBACK });
  link.click();
  // tras el clic: la descarga ya tiene el blob
  setTimeout(() => URL.revokeObjectURL(url));
}

// el cuerpo json de una respuesta fallida de la api; null si no lo hay (red caída, cuerpo no json)
export function apiErrorBody(err: unknown): { error?: string; [key: string]: unknown } | null {
  if (!(err instanceof ApiError)) return null;
  try {
    return JSON.parse(err.message) as { error?: string };
  } catch {
    return null;
  }
}

// su código { error }
export const apiErrorCode = (err: unknown): string | null => apiErrorBody(err)?.error ?? null;

/** un 404 de la api es la página de no encontrado */
export const orNotFound = <T>(request: Promise<T>): Promise<T> =>
  request.catch((err: unknown) => {
    if (err instanceof ApiError && err.status === HTTP_NOT_FOUND) error(HTTP_NOT_FOUND);
    throw err;
  });

// sin el consentimiento de salud, comida y peso responden 403 { error: 'consent' }: null, y la pantalla lo pide
export const ifConsented = <T>(request: Promise<T>): Promise<T | null> =>
  request.catch((err: unknown) => {
    if (apiErrorCode(err) === CONSENT_ERROR) return null;
    throw err;
  });
