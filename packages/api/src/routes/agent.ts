// el asistente de agentes (/api/agent): estado (máquinas, avisos de vinculación, último ping, comando de setup),
// «es mi ordenador», revocar una máquina, descartar un aviso, el ping y, solo con el host falso de desarrollo, una
// vinculación simulada. cada escritura devuelve el estado entero
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { SIMULATED_BACKENDS, type AgentError, type AgentStatusResponse } from '@jevi/contracts';
import { agentStatus, confirmMachine, dismissPairingNotice, requestPing, simulatePairing, unpairMachine } from '../services/agent/machines.js';
import { idSchema } from './nutrition-schemas.js';
import { AGENT_ERROR_STATUS, API_ERRORS, HTTP_STATUS } from '../constants.js';
import type { AppEnv } from '../app-env.js';

const simulateSchema = z.object({ backend: z.enum(SIMULATED_BACKENDS) }).strict();

const status = (c: Context<AppEnv>, code: 200 | 201 | 202 = HTTP_STATUS.ok) => c.json<AgentStatusResponse>(agentStatus(c.get('user').id, Date.now()), code);
const invalid = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
const notFound = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
const failed = (c: Context<AppEnv>, error: AgentError) => c.json({ error }, AGENT_ERROR_STATUS[error]);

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

export default agent;
