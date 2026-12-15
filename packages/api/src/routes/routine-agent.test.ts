// el cambio de rutina del agente (j6a) contra la api entera y el hevy falso (nunca el de verdad): con
// HEVY_ROUTINE_WRITE apagado, nada sale; la propuesta semanal confirmada por el mismo camino de escritura, solo con la
// puerta de ia de hevy, y su reintento. en su propio proceso: cada aplicación reserva su hueco del presupuesto global
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { and, eq, isNotNull } from 'drizzle-orm';
import { AI_PROCESSING_CONSENT, CONSENT_VERSIONS, DEFAULT_TIMEZONE, type RoutineProposalView, type WeeklyStatusResponse } from '@jevi/contracts';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import { routineProposal } from '../db/schema.js';
import { grantConsent } from '../queries/consents.js';
import { getHevyRoutine } from '../queries/hevy.js';
import { getRoutineProposalOfWeekly } from '../queries/routines.js';
import { createWeeklyEvaluation, getWeeklyProposal, listWeeklyProposals, saveWeeklyEvaluationResult, upsertWeeklyProposal } from '../queries/weekly.js';
import { lastClosedWeek } from '../services/agent/weekly.js';
import { cookie, routineTestEnv, SQUAT, WRITE } from '../testing/routine-env.js';
import { HEVY_ROUTINE_WRITE } from '../constants.js';

const { fake, cleanup, proposalsOf, decide, decided, progressing, puts } = routineTestEnv('jevi-routine-agent-');
after(cleanup);
// la escritura encendida salvo en su propio test
afterEach(() => {
  process.env.HEVY_ROUTINE_WRITE = HEVY_ROUTINE_WRITE.on;
  delete process.env.HEVY_AI_APPROVAL;
  fake.state.routinePutIgnored = false;
  fake.state.routinePutFailure = null;
  fake.state.routinePutTransform = null;
  fake.state.routinePutHold = null;
});

// una revisión hecha de la última semana cerrada con un cambio de rutina del agente sobre la sentadilla (5-7, 180 s)
function weeklyRoutineChange(user: Awaited<ReturnType<typeof progressing>>) {
  grantConsent(user.userId, { kind: AI_PROCESSING_CONSENT, version: CONSENT_VERSIONS[AI_PROCESSING_CONSENT], textSha256: 'b'.repeat(64) });
  const week = lastClosedWeek(Date.now(), DEFAULT_TIMEZONE);
  const evaluation = createWeeklyEvaluation(user.userId, week, 'button')!;
  assert.ok(saveWeeklyEvaluationResult(user.userId, evaluation.id, { schema: 'weekly_eval/1', summary: 'ok', scores: [], findings: [], recommendations: [] }, { model: null, provider: null }));
  const stored = getHevyRoutine(user.userId, user.routineId)!;
  const payload = { routineId: user.routineId, routineTitle: stored.title, exerciseId: SQUAT, exerciseTitle: 'squat', weightKg: null, repMin: 5, repMax: 7, restSeconds: 180, reason: 'r', baseUpdatedAt: stored.updatedAt!.getTime() };
  upsertWeeklyProposal(user.userId, { evaluationId: evaluation.id, kind: 'routine_change', subject: `${user.routineId}:${SQUAT}`, payload, hevyDerived: true });
  const weekly = listWeeklyProposals(user.userId, evaluation.id)[0]!;
  const confirm = () =>
    app.request(`/api/weekly/proposals/${weekly.id}/confirm`, { method: 'POST', headers: { ...cookie(user.token), ...WRITE }, body: JSON.stringify({ updatedAt: weekly.updatedAt.getTime() }) });
  return { week, weekly, confirm };
}

test('con HEVY_ROUTINE_WRITE apagado (por defecto) se proponen y se ven, pero aplicar y confirmar responden hevy_write_off sin llamar a hevy', async () => {
  delete process.env.HEVY_ROUTINE_WRITE;
  const user = await progressing('write-off');
  assert.equal(user.proposal.status, 'proposed', 'la propuesta se genera y se ve');
  const { weekly, confirm } = weeklyRoutineChange(user);
  process.env.HEVY_AI_APPROVAL = 'standing';
  for (const value of [undefined, 'off', 'ON', 'true']) {
    if (value === undefined) delete process.env.HEVY_ROUTINE_WRITE;
    else process.env.HEVY_ROUTINE_WRITE = value;
    const calls = fake.calls.length;
    const applied = await decide(user.token, user.proposal);
    assert.equal(applied.status, 409, String(value));
    assert.deepEqual(await applied.json(), { error: 'hevy_write_off' });
    const confirmed = await confirm();
    assert.equal(confirmed.status, 409, String(value));
    assert.deepEqual(await confirmed.json(), { error: 'hevy_write_off' });
    assert.equal(fake.calls.length, calls, 'ni GET ni PUT');
  }
  assert.equal(getWeeklyProposal(user.userId, weekly.id)?.status, 'proposed', 'confirmar no cambia nada');
  assert.deepEqual(await proposalsOf(user.token), [user.proposal]);

  process.env.HEVY_ROUTINE_WRITE = HEVY_ROUTINE_WRITE.on;
  assert.equal((await decided(user.token, user.proposal)).status, 'applied', 'encendida, se escribe');
});

test('la propuesta semanal confirmada se escribe en hevy solo con la puerta de ia de hevy abierta; retirar la ia la borra', async () => {
  const user = await progressing('agent');
  const { week, weekly, confirm } = weeklyRoutineChange(user);
  const review = async () => ((await (await app.request(`/api/weekly?week=${week}`, { headers: cookie(user.token) })).json()) as WeeklyStatusResponse).evaluation!.proposals[0]!;
  const pending = await review();
  assert.ok(pending.kind === 'routine_change');
  assert.deepEqual(pending.before, { weightKg: 140, repMin: 6, repMax: 8, restSeconds: 120 }, 'la tarjeta de aceptar muestra antes → después');

  const sent = puts();
  const gated = await confirm();
  assert.equal(gated.status, 403);
  assert.deepEqual(await gated.json(), { error: 'hevy_gate' });
  assert.equal(getWeeklyProposal(user.userId, weekly.id)?.status, 'proposed', 'con la puerta cerrada no cambia nada');
  assert.equal(puts(), sent);

  process.env.HEVY_AI_APPROVAL = 'on_demand';
  assert.equal((await confirm()).status, 200);
  assert.equal(getWeeklyProposal(user.userId, weekly.id)?.status, 'confirmed');
  const shown = await review();
  assert.ok(shown.kind === 'routine_change' && shown.writeback);
  assert.deepEqual([shown.writeback.source, shown.writeback.status, shown.writeback.change], ['agent', 'applied', { weightKg: null, repMin: 5, repMax: 7, restSeconds: 180 }]);
  const squat = fake.routine(user.hevyUser, user.routineId)!.exercises!.find((e) => e.exercise_template_id === SQUAT)!;
  assert.equal(squat.rest_seconds, 180);
  assert.deepEqual(squat.sets!.map((set) => [set.weight_kg, set.rep_range]), [[70, null], ...Array.from({ length: 3 }, () => [140, { start: 5, end: 7, unit: 'reps' }])]);
  const [code] = await proposalsOf(user.token);
  assert.deepEqual([code!.id, code!.status], [user.proposal.id, 'proposed'], 'la de código sigue, sobre la versión nueva de la rutina');
  assert.notEqual(code!.updatedAt, user.proposal.updatedAt);
  const written = getRoutineProposalOfWeekly(user.userId, weekly.id)!;
  assert.equal(JSON.parse(written.hevyBeforeJson!).exercises.find((e: { exercise_template_id: string }) => e.exercise_template_id === SQUAT).rest_seconds, 120, 'el GET de antes del PUT');
  assert.equal(JSON.parse(written.hevyResponseJson!).exercises.find((e: { exercise_template_id: string }) => e.exercise_template_id === SQUAT).rest_seconds, 180, 'y el que lo verificó');

  assert.equal((await app.request('/api/consents/withdraw', { method: 'POST', headers: { ...cookie(user.token), ...WRITE }, body: JSON.stringify({ kind: 'ai_processing' }) })).status, 204);
  assert.equal(getRoutineProposalOfWeekly(user.userId, weekly.id), null, 'retirar la ia borra su escritura (con su rutina de antes)');
  assert.equal(getDb().select().from(routineProposal).where(and(eq(routineProposal.userId, user.userId), isNotNull(routineProposal.hevyBeforeJson))).all().length, 0);
  assert.deepEqual((await proposalsOf(user.token)).map((p) => p.id), [user.proposal.id], 'la de código se queda');
});

test('la del agente se reintenta solo con la puerta abierta', async () => {
  const user = await progressing('agent-retry');
  const current = new Date();
  const row = getDb()
    .insert(routineProposal)
    .values({
      userId: user.userId,
      source: 'agent',
      routineId: user.routineId,
      exerciseId: SQUAT,
      basis: 'weekly:0',
      change: { weightKg: null, repMin: null, repMax: null, restSeconds: 90 },
      before: { weightKg: 140, repMin: 6, repMax: 8, restSeconds: 120 },
      evidence: { kind: 'agent', reason: 'r' },
      baseUpdatedAt: getHevyRoutine(user.userId, user.routineId)!.updatedAt,
      createdAt: current,
      updatedAt: current,
    })
    .returning()
    .get();
  const seen = { id: row.id, updatedAt: row.updatedAt.getTime() };
  const res = await decide(user.token, seen);
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: 'hevy_gate' });
  grantConsent(user.userId, { kind: AI_PROCESSING_CONSENT, version: CONSENT_VERSIONS[AI_PROCESSING_CONSENT], textSha256: 'b'.repeat(64) });
  process.env.HEVY_AI_APPROVAL = 'standing';
  assert.equal(((await (await decide(user.token, seen)).json()) as RoutineProposalView).status, 'applied');
  assert.equal(getDb().select().from(routineProposal).where(and(eq(routineProposal.userId, user.userId), eq(routineProposal.source, 'agent'))).get()?.status, 'applied');
});
