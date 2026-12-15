// la revisión semanal (/api/weekly): el estado de una semana (por defecto la última cerrada) con su evaluación y sus
// propuestas, la petición fija de los lunes, el botón «revisa esta semana», informar de una evaluación y confirmar o
// descartar una propuesta en la versión vista (los objetivos, por el mismo camino que a mano; un cambio de rutina, escribiéndolo en hevy). todo bajo el consentimiento de salud;
// pedir, además, bajo el de ia y con un runner confirmado
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  DEFAULT_TIMEZONE,
  isLocalDate,
  TARGETS_ERROR,
  TERMS_CONSENT,
  WEEKLY_QUERY,
  weekStartOf,
  type GoalResponse,
  type TargetsErrorResponse,
  type WeeklyEvaluationView,
  type WeeklyStatusResponse,
} from '@jevi/contracts';
import { config } from '../config.js';
import { hasActiveConsent } from '../queries/consents.js';
import { setAgentOptIn, type SeenProposal } from '../queries/weekly.js';
import { goalView } from '../services/metrics.js';
import { confirmWeeklyProposal, dismissWeeklyProposal, lastClosedWeek, reportWeeklyEvaluation, requestWeeklyEvaluation, weeklyStatus, type ProposalDecision } from '../services/agent/weekly.js';
import { idSchema } from './nutrition-schemas.js';
import { AGENT_ERROR_STATUS, API_ERRORS, HTTP_STATUS, ROUTINE_ERROR_STATUS } from '../constants.js';
import { requireHealthConsent } from './guards.js';
import type { AppEnv } from '../app-env.js';

// el lunes de una semana iso
const weekSchema = z.string().refine((date) => isLocalDate(date) && weekStartOf(date) === date);
const requestSchema = z.object({ weekStart: weekSchema }).strict();
const standingSchema = z.object({ enabled: z.boolean() }).strict();
// la versión de la propuesta que vio el titular
const decisionSchema = z.object({ updatedAt: z.number().int().nonnegative() }).strict();

const invalid = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
const notFound = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.notFound }, HTTP_STATUS.notFound);
const closed = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.closed }, AGENT_ERROR_STATUS.closed);
const status = (c: Context<AppEnv>, weekStart: string) => c.json<WeeklyStatusResponse>(weeklyStatus(c.get('user').id, weekStart));
// los de un cambio de rutina (escribirlo en hevy) además de no encontrada y ya decidida
const decided = (c: Context<AppEnv>, result: ProposalDecision) => {
  if ('issues' in result) return c.json<TargetsErrorResponse>({ error: TARGETS_ERROR, issues: result.issues }, HTTP_STATUS.unprocessable);
  if ('error' in result) return c.json({ error: result.error }, ROUTINE_ERROR_STATUS[result.error]);
  return c.json<GoalResponse>(goalView(c.get('user').id));
};

const weekly = new Hono<AppEnv>();
weekly.use('*', requireHealthConsent);

weekly.get('/', (c) => {
  const week = c.req.query(WEEKLY_QUERY.week);
  if (week === undefined) return status(c, lastClosedWeek(Date.now(), c.get('user').timezone ?? DEFAULT_TIMEZONE));
  const parsed = weekSchema.safeParse(week);
  return parsed.success ? status(c, parsed.data) : invalid(c);
});

// bajo HEVY_AI_APPROVAL on_demand no hay lunes: solo el botón
weekly.put('/standing', async (c) => {
  const body = standingSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  // quitarla no espera a los términos (TERMS_EXEMPT_WRITES); ponerla, sí
  if (body.data.enabled && !hasActiveConsent(c.get('user').id, TERMS_CONSENT)) return c.json({ error: API_ERRORS.terms }, HTTP_STATUS.forbidden);
  if (body.data.enabled && config.hevyAiApproval === 'on_demand') return closed(c);
  setAgentOptIn(c.get('user').id, 'weekly', body.data.enabled);
  return c.body(null, HTTP_STATUS.noContent);
});

weekly.post('/', async (c) => {
  const body = requestSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return invalid(c);
  const result = requestWeeklyEvaluation(c.get('user').id, body.data.weekStart, 'button', Date.now());
  return 'error' in result ? c.json({ error: result.error }, AGENT_ERROR_STATUS[result.error]) : c.json<WeeklyEvaluationView>(result, HTTP_STATUS.accepted);
});

weekly.post('/:id/report', (c) => {
  const id = idSchema.safeParse(c.req.param('id'));
  if (!id.success) return invalid(c);
  return reportWeeklyEvaluation(c.get('user').id, id.data) ? c.body(null, HTTP_STATUS.noContent) : notFound(c);
});

// la propuesta vista (id y updatedAt); null si la petición no vale
export async function seenOf(c: Context<AppEnv>): Promise<SeenProposal | null> {
  const id = idSchema.safeParse(c.req.param('id'));
  const body = decisionSchema.safeParse(await c.req.json().catch(() => null));
  return id.success && body.success ? { id: id.data, updatedAt: body.data.updatedAt } : null;
}

weekly.post('/proposals/:id/confirm', async (c) => {
  const seen = await seenOf(c);
  return seen ? decided(c, await confirmWeeklyProposal(c.get('user').id, seen, Date.now())) : invalid(c);
});

weekly.post('/proposals/:id/dismiss', async (c) => {
  const seen = await seenOf(c);
  return seen ? decided(c, dismissWeeklyProposal(c.get('user').id, seen)) : invalid(c);
});

export default weekly;
