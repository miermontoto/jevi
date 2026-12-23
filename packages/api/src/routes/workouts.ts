// la evaluación de entrenos (/api/workouts): las de los entrenos recientes (o la de uno) con la petición fija, el botón «evalúa este
// entreno» (el id de hevy va en el cuerpo, nunca en la ruta) e informar de una evaluación. todo bajo el consentimiento
// de salud; pedir, además, bajo el de ia, con un runner confirmado y la puerta de ia de hevy abierta
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { TERMS_CONSENT, WORKOUT_EVALUATIONS_QUERY, type WorkoutEvaluationsResponse, type WorkoutEvaluationView } from '@jevi/contracts';
import { config } from '../config.js';
import { hasActiveConsent } from '../queries/consents.js';
import { setAgentOptIn } from '../queries/weekly.js';
import { reportWorkoutEvaluation, requestWorkoutEvaluation, workoutStatus } from '../services/agent/workout.js';
import { idSchema } from './nutrition-schemas.js';
import { AGENT_ERROR_STATUS, API_ERRORS, HEVY_ID_MAX_CHARS, HTTP_STATUS } from '../constants.js';
import { requireHealthConsent } from './guards.js';
import type { AppEnv } from '../app-env.js';

const workoutIdSchema = z.string().min(1).max(HEVY_ID_MAX_CHARS);
const requestSchema = z.object({ workoutId: workoutIdSchema }).strict();
const statusQuery = z.object({ [WORKOUT_EVALUATIONS_QUERY.workout]: workoutIdSchema.optional() });
const standingSchema = z.object({ enabled: z.boolean() }).strict();

const invalid = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
const notFound = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);

const workouts = new Hono<AppEnv>();
workouts.use('*', requireHealthConsent);

workouts.get('/evaluations', (c) => {
  const query = statusQuery.safeParse(c.req.query());
  return query.success ? c.json<WorkoutEvaluationsResponse>(workoutStatus(c.get('user').id, query.data.workout)) : invalid(c);
});

// bajo HEVY_AI_APPROVAL on_demand no hay petición fija: solo el botón
workouts.put('/standing', async (c) => {
  const body = standingSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  // quitarla no espera a los términos (TERMS_EXEMPT_WRITES); ponerla, sí
  if (body.data.enabled && !hasActiveConsent(c.get('user').id, TERMS_CONSENT)) return c.json({ error: API_ERRORS.terms }, HTTP_STATUS.forbidden);
  if (body.data.enabled && config.hevyAiApproval === 'on_demand') return c.json({ error: API_ERRORS.closed }, AGENT_ERROR_STATUS.closed);
  setAgentOptIn(c.get('user').id, 'workout', body.data.enabled);
  return c.body(null, HTTP_STATUS.noContent);
});

workouts.post('/evaluations', async (c) => {
  const body = requestSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  const result = requestWorkoutEvaluation(c.get('user').id, body.data.workoutId, 'button', Date.now());
  if (!result) return notFound(c);
  return 'error' in result ? c.json({ error: result.error }, AGENT_ERROR_STATUS[result.error]) : c.json<WorkoutEvaluationView>(result, HTTP_STATUS.accepted);
});

workouts.post('/evaluations/:id/report', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  return reportWorkoutEvaluation(c.get('user').id, id.data) ? c.body(null, HTTP_STATUS.noContent) : notFound(c);
});

export default workouts;
