// entorno de los tests de escritura de rutinas (j6a): el de hevy con la escritura encendida y atajos contra la api
// entera y el hevy falso (nunca el de verdad): un titular cuya banca progresa, listar, aplicar y descartar
import assert from 'node:assert/strict';
import type { RoutineProposalsResponse, RoutineProposalView } from '@jevi/contracts';
import app from '../app.js';
import { linkHevyAccount } from '../services/hevy/connect.js';
import { hevySyncIdle } from '../services/hevy/sync.js';
import { HEVY_ROUTINE_WRITE, SESSION_COOKIE } from '../constants.js';
import { makeRoutine, makeWorkout } from './fake-hevy.js';
import { hevyTestEnv, testUser } from './hevy-env.js';

const DAY = 86_400_000;
export const BENCH = 'BENCH';
export const SQUAT = 'SQUAT';
export const NEXT_KG = 102.5;
export const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
export const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });

export function routineTestEnv(prefix: string) {
  const env = hevyTestEnv(prefix);
  const { fake } = env;
  process.env.HEVY_ROUTINE_WRITE = HEVY_ROUTINE_WRITE.on;
  const now = Date.now();
  const proposalsOf = async (token: string) => ((await (await app.request('/api/routines/proposals', { headers: cookie(token) })).json()) as RoutineProposalsResponse).proposals;
  const decide = (token: string, proposal: { id: number; updatedAt: number }, action = 'apply', updatedAt = proposal.updatedAt) =>
    app.request(`/api/routines/proposals/${proposal.id}/${action}`, { method: 'POST', headers: { ...cookie(token), ...WRITE }, body: JSON.stringify({ updatedAt }) });
  const decided = async (token: string, proposal: RoutineProposalView, action = 'apply') => {
    const res = await decide(token, proposal, action);
    assert.equal(res.status, 200);
    return (await res.json()) as RoutineProposalView;
  };

  // titular enlazado con una rutina (press de banca 3-5 a 100 kg y sentadilla 6-8 a 140 kg) y dos entrenos de 100 kg × 5
  // a rpe 8: la banca llega al tope de su rango dos veces (+2,5 kg); la sentadilla no. con `notes` (por defecto), un GET
  // que trae las notas de la rutina; null, uno como el de la spec
  async function progressing(sub: string, { notes = 'nota de la rutina' as string | null } = {}) {
    const hevyUser = `h-${sub}`;
    const routineId = `rt-${sub}`;
    fake.addUser(hevyUser);
    fake.setRoutines(hevyUser, [makeRoutine(routineId, [{ template: BENCH, weightKg: 100, repMin: 3, repMax: 5 }, { template: SQUAT, weightKg: 140, repMin: 6, repMax: 8 }], { notes: notes ?? undefined })]);
    fake.putWorkout(hevyUser, makeWorkout(`${sub}-1`, now - 4 * DAY));
    fake.putWorkout(hevyUser, makeWorkout(`${sub}-2`, now - DAY));
    const user = testUser(sub);
    assert.equal(await linkHevyAccount(user.userId, fake.code(hevyUser), false), 'connected');
    await hevySyncIdle();
    const proposals = await proposalsOf(user.token);
    assert.equal(proposals.length, 1);
    return { ...user, hevyUser, routineId, proposal: proposals[0]! };
  }

  return { ...env, now, DAY, proposalsOf, decide, decided, progressing, puts: () => fake.count('PUT ') };
}
