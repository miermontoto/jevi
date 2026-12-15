// las propuestas de cambio de rutina (/api/routines, j6a): las de doble progresión de la pestaña de entreno, y aplicar
// o descartar una en la versión vista (también las de una revisión semanal confirmada, para reintentar). aplicar la
// escribe en hevy (services/routines.ts). todo bajo el consentimiento de salud
import { Hono, type Context } from 'hono';
import type { RoutineProposalsResponse, RoutineProposalView } from '@jevi/contracts';
import { applyRoutineProposal, dismissRoutineProposal, listCodeRoutineProposals, type RoutineApplyResult } from '../services/routines.js';
import { API_ERRORS, HTTP_STATUS, ROUTINE_ERROR_STATUS } from '../constants.js';
import { requireHealthConsent } from './guards.js';
import { seenOf } from './weekly.js';
import type { AppEnv } from '../app-env.js';

const invalid = (c: Context<AppEnv>) => c.json({ error: API_ERRORS.invalid }, HTTP_STATUS.badRequest);
const decided = (c: Context<AppEnv>, result: RoutineApplyResult) =>
  'error' in result ? c.json({ error: result.error }, ROUTINE_ERROR_STATUS[result.error]) : c.json<RoutineProposalView>(result.proposal);

const routines = new Hono<AppEnv>();
routines.use('*', requireHealthConsent);

routines.get('/proposals', (c) => c.json<RoutineProposalsResponse>({ proposals: listCodeRoutineProposals(c.get('user').id, Date.now()) }));

routines.post('/proposals/:id/apply', async (c) => {
  const seen = await seenOf(c);
  return seen ? decided(c, await applyRoutineProposal(c.get('user').id, seen)) : invalid(c);
});

routines.post('/proposals/:id/dismiss', async (c) => {
  const seen = await seenOf(c);
  return seen ? decided(c, dismissRoutineProposal(c.get('user').id, seen)) : invalid(c);
});

export default routines;
