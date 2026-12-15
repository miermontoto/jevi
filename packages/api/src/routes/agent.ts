// el asistente de agentes (/api/agent): estado (máquinas, avisos de vinculación, último ping, comando de setup),
// «es mi ordenador», revocar una máquina, descartar un aviso, el ping y, solo con el host falso de desarrollo, una
// vinculación simulada; cada una de esas escrituras devuelve el estado entero. y de un run de evaluación: contestar su
// pregunta y su feed en vivo, por titular y con los consentimientos y la puerta de su clase
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { AGENT_ANSWER_MAX_CHARS, AGENT_ERRORS, CONSENT_ERROR, SIMULATED_BACKENDS, type AgentError, type AgentRunFeed, type AgentStatusResponse } from '@jevi/contracts';
import { agentStatus, confirmMachine, dismissPairingNotice, requestPing, simulatePairing, unpairMachine } from '../services/agent/machines.js';
import { answerQuestion, reportQuestion, runFeed, type AnswerError } from '../services/agent/runs.js';
import { idSchema } from './nutrition-schemas.js';
import { AGENT_ERROR_STATUS, API_ERRORS, HTTP_STATUS } from '../constants.js';
import type { AppEnv } from '../app-env.js';

const simulateSchema = z.object({ backend: z.enum(SIMULATED_BACKENDS) }).strict();
const answerSchema = z.object({ answer: z.string().min(1).max(AGENT_ANSWER_MAX_CHARS) }).strict();
const RUN_ERROR_STATUS: Readonly<Record<AnswerError, 400 | 403 | 404 | 409>> = {
  [API_ERRORS.notFound]: HTTP_STATUS.notFound,
  [API_ERRORS.invalid]: HTTP_STATUS.badRequest,
  [AGENT_ERRORS.closed]: AGENT_ERROR_STATUS.closed,
  [AGENT_ERRORS.aiConsent]: AGENT_ERROR_STATUS.ai_consent,
  [CONSENT_ERROR]: HTTP_STATUS.forbidden,
  [AGENT_ERRORS.hevyGate]: AGENT_ERROR_STATUS.hevy_gate,
};

const status = (c: Context<AppEnv>, code: 200 | 201 | 202 = HTTP_STATUS.ok) => c.json<AgentStatusResponse>(agentStatus(c.get('user').id, Date.now()), code);
const invalid = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
const notFound = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
const failed = (c: Context<AppEnv>, error: AgentError) => c.json({ error }, AGENT_ERROR_STATUS[error]);
const runFailed = (c: Context<AppEnv>, error: AnswerError) => c.json({ error }, RUN_ERROR_STATUS[error]);

const agent = new Hono<AppEnv>();

agent.get('/', (c) => status(c));

agent.post('/machines/:id/confirm', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  return confirmMachine(c.get('user').id, id.data) ? status(c) : notFound(c);
});

agent.delete('/machines/:id', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  return unpairMachine(c.get('user').id, id.data) ? status(c) : notFound(c);
});

agent.post('/notices/:id/dismiss', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  return dismissPairingNotice(c.get('user').id, id.data) ? status(c) : notFound(c);
});

agent.post('/ping', (c) => {
  const result = requestPing(c.get('user').id, Date.now());
  return result ? failed(c, result.error) : status(c, HTTP_STATUS.accepted);
});

agent.post('/simulate', async (c) => {
  const body = simulateSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  const result = await simulatePairing(c.get('user').id, body.data.backend);
  if (!result) return notFound(c);
  return 'error' in result ? failed(c, result.error) : status(c, HTTP_STATUS.created);
});

agent.post('/questions/:id/answer', async (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  const body = answerSchema.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !body.success) return invalid(c);
  const result = answerQuestion(c.get('user').id, id.data, body.data.answer, Date.now());
  return 'error' in result ? runFailed(c, result.error) : c.body(null, HTTP_STATUS.noContent);
});

agent.post('/questions/:id/report', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  const result = reportQuestion(c.get('user').id, id.data);
  return 'error' in result ? runFailed(c, result.error) : c.body(null, HTTP_STATUS.noContent);
});

agent.get('/runs/:id/feed', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  const feed = runFeed(c.get('user').id, id.data);
  return 'error' in feed ? runFailed(c, feed.error) : c.json<AgentRunFeed>(feed);
});

export default agent;
