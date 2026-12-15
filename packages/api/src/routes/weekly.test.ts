// la revisión semanal contra el host falso: de punta a punta (pedirla, el run con su prompt, el bundle enviado con su
// hash, el lint rechazando ids y números inventados, la propuesta de objetivos validada y confirmada por el mismo camino
// que a mano, informar), idempotente por semana y con cupo, el re-encolado, el fallo a la vista (también pasado su
// tope; sin latido, lost, sigue vivo), el lunes (que bajo HEVY_AI_APPROVAL on_demand no se programa: solo el botón) y las purgas de ia y de la
// desconexión de hevy
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { and, eq } from 'drizzle-orm';
import { RH_CLOSE_REASON, RUN_HEARTBEAT_TIMEOUT_MS, RUN_SEGMENT_GRACE_MS, RUN_STATUS } from '@platform/runner-host';
import type { FakeDaemon } from '@platform/runner-host/testing';
import { V0_RESULT_STATUS } from '@platform/runner-protocol';
import { addDays, DEFAULT_TIMEZONE, localDate, weekStartOf, type GoalResponse, type WeekBundle, type WeeklyEvaluationView, type WeeklyStatusResponse } from '@jevi/contracts';
import { syntheticHistory } from '@jevi/metrics';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import { auditLog, userGoal, users, weeklyEvaluation, weeklyProposal } from '../db/schema.js';
import {
  createWeeklyEvaluation,
  getWeeklyEvaluation,
  listWeeklyProposals,
  markWeeklyEvaluationHevyDerived,
  moveWeeklyEvaluation,
  saveUserTargets,
  saveWeeklyEvaluationResult,
  upsertWeeklyProposal,
} from '../queries/weekly.js';
import { scheduleWeeklyEvaluations } from '../services/agent/weekly.js';
import { WEEKLY_WELLBEING_RULE } from '../services/agent/prompts.js';
import type { AgentExt } from '../services/agent/host.js';
import { hevyDerivedCounts, testUser, totalOf } from '../testing/hevy-env.js';
import { agentTestEnv, callTool, claim, confirmedDaemon, connectHevyRow, grantAiConsent, type AgentTestHost } from '../testing/agent-env.js';
import { storeHistory } from '../testing/metrics-env.js';
import { AGENT_KIND, AGENT_RUN_ERRORS, AGENT_TOOL, SESSION_COOKIE, WEEKLY, type AuditAction } from '../constants.js';

const env = agentTestEnv('jevi-weekly-');
after(env.cleanup);
afterEach(() => {
  delete process.env.HEVY_AI_APPROVAL;
});
const host: AgentTestHost = env.host;

const WEEKS = 8;
const DAY_MS = 86_400_000;
const REPORTED_MODEL = 'claude-opus-4-5';
const PROFILE = { sex: 'male', birthYear: 1988, heightCm: 180 } as const;
const today = () => localDate(Date.now(), DEFAULT_TIMEZONE);
const THIS_WEEK = weekStartOf(today());
const LAST_WEEK = addDays(THIS_WEEK, -7);
const history = syntheticHistory({ seed: 11, start: addDays(THIS_WEEK, -WEEKS * 7), weeks: WEEKS, profile: PROFILE });

const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const get = (token: string, path: string) => app.request(path, { headers: cookie(token) });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });
const statusOf = async (token: string, week = LAST_WEEK) => (await (await get(token, `/api/weekly?week=${week}`)).json()) as WeeklyStatusResponse;
const requestWeek = (token: string, weekStart = LAST_WEEK) => send(token, 'POST', '/api/weekly', { weekStart });
const audits = (userId: number, action: AuditAction) => getDb().select().from(auditLog).where(and(eq(auditLog.userId, userId), eq(auditLog.action, action))).all();
const done = (daemon: FakeDaemon<AgentExt>, run: { id: string; segment: number }) => daemon.result(run.id, { segment: run.segment, status: V0_RESULT_STATUS.done, result: 'ok', model: REPORTED_MODEL });
// el cupo diario ya pasó: los audits de la revisión, a hace dos días
const ageQuota = (userId: number) =>
  getDb()
    .update(auditLog)
    .set({ at: new Date(Date.now() - 2 * DAY_MS) })
    .where(and(eq(auditLog.userId, userId), eq(auditLog.action, 'ai.weekly')))
    .run();

// titular con historial (sin hevy conectado: la puerta cerrada), perfil, ia y una máquina confirmada
async function weeklyUser(sub: string, { daemon = true } = {}) {
  const user = testUser(sub);
  grantAiConsent(user.userId);
  storeHistory(user.userId, history);
  assert.equal((await send(user.token, 'PUT', '/api/metrics/profile', PROFILE)).status, 204);
  return { ...user, daemon: daemon ? await confirmedDaemon(host, user.userId) : null };
}

// lo que el agente escribiría citando solo el bundle enviado
const evaluationFrom = (bundle: WeekBundle) => ({
  summary: `You logged ${bundle.fields.intake!.value.completeDays} complete days at ${bundle.fields.intake!.value.meanKcal} kcal on average.`,
  scores: bundle.fields.anchors.map((a) => ({ dimension: a.value.dimension, score: a.value.score })),
  findings: [{ text: 'Logging was consistent.', evidence: ['intake'] }],
  recommendations: [{ text: 'Keep logging every meal.', success_metric: 'Every day complete', evidence: ['intake', 'anchor.logging'] }],
});

test('de punta a punta: el run lee el bundle, el lint rechaza lo inventado, propone objetivos y el titular los confirma', async () => {
  const user = await weeklyUser('weekly-e2e');
  assert.deepEqual(await statusOf(user.token), { standing: false, scheduled: true, blocked: null, evaluation: null });
  const requested = await requestWeek(user.token);
  assert.equal(requested.status, 202);
  const view = (await requested.json()) as WeeklyEvaluationView;
  assert.deepEqual([view.weekStart, view.trigger, view.status, view.evaluation, view.ai], [LAST_WEEK, 'button', 'evaluating', null, null]);
  assert.equal(((await (await requestWeek(user.token)).json()) as WeeklyEvaluationView).id, view.id, 'la misma semana devuelve la misma');
  assert.equal(audits(user.userId, 'ai.weekly').length, 1, 'y no gasta cupo');

  const { run, token, principal } = await claim(host, user.daemon!);
  assert.ok(run.prompt.includes('weekly/2') && run.prompt.includes(AGENT_TOOL.submitEvaluation));
  assert.ok(run.prompt.includes(WEEKLY_WELLBEING_RULE), 'el prompt nunca deja felicitar un déficit');
  assert.ok(!run.policy.toolset.platformTools.includes(AGENT_TOOL.proposeRoutineChange), 'sin la puerta de hevy, sin cambios de rutina');
  const early = await callTool(host, token, AGENT_TOOL.submitEvaluation, { summary: 'ok', scores: [], findings: [], recommendations: [] });
  assert.ok(!early.ok && early.text.includes(AGENT_TOOL.getMetricsBundle), 'antes, el bundle');

  const sent = await callTool(host, token, AGENT_TOOL.getMetricsBundle);
  assert.ok(sent.ok);
  const bundle = sent.data.bundle as WeekBundle;
  assert.deepEqual([bundle.weekStart, bundle.hevy_derived, sent.data.goal.kind, sent.data.userTargets], [LAST_WEEK, false, 'maintain', null]);
  assert.equal(getWeeklyEvaluation(user.userId, view.id)?.bundleHash, bundle.hash, 'se guarda el hash de lo enviado');
  assert.deepEqual(await callTool(host, token, AGENT_TOOL.getPriorEvaluations), { ok: true, data: { evaluations: [] } });

  const valid = evaluationFrom(bundle);
  const invented = await callTool(host, token, AGENT_TOOL.submitEvaluation, { ...valid, findings: [{ text: 'Sleep was short.', evidence: ['sleep'] }] });
  assert.ok(!invented.ok && invented.text.includes('findings[0].evidence[0]: unknown_id') && invented.text.includes('2 attempts left'), 'un id inventado');
  const number = await callTool(host, token, AGENT_TOOL.submitEvaluation, { ...valid, summary: 'You burned 98765 kcal.' });
  assert.ok(!number.ok && number.text.includes('summary number #1: number') && !number.text.includes('98765'), 'un número inventado, sin su valor');

  const base = (bundle.fields.nextTargets ?? bundle.fields.targets)!.value;
  const proteinG = Math.round(base.weightKg * 1.8);
  const fatG = Math.ceil(Math.max(base.weightKg * 0.6, (base.kcal * 0.2) / 9)) + 5;
  const low = await callTool(host, token, AGENT_TOOL.proposeTargets, { kcal: Math.round(base.kcal) - 400, protein_g: proteinG, fat_g: fatG, reason: 'Faster cut.' });
  assert.ok(!low.ok && low.text.includes('kcal_step'), 'más de 150 kcal de los vigentes');
  // mantener: el gasto mismo, a menos de 150 kcal de los vigentes (los calculados van con su tope de paso); 100 por debajo
  // de él ya sería un corte
  const tdee = bundle.fields.tdee!.value.kcal!;
  assert.ok(Math.abs(tdee - base.kcal) <= 150, 'el gasto está a un paso de los vigentes');
  const cut = await callTool(host, token, AGENT_TOOL.proposeTargets, { kcal: tdee - 150, protein_g: proteinG, fat_g: fatG, reason: 'Cut a little.' });
  assert.ok(!cut.ok && cut.text.includes('kcal_rate'), 'mantener no admite un corte');
  const madeUp = await callTool(host, token, AGENT_TOOL.proposeTargets, { kcal: tdee, protein_g: proteinG, fat_g: fatG, reason: 'You burned 98765 kcal.' });
  assert.ok(!madeUp.ok && madeUp.text.includes('reason number #1: number'), 'el motivo pasa el lint de números');
  const proposed = await callTool(host, token, AGENT_TOOL.proposeTargets, { kcal: tdee, protein_g: proteinG, fat_g: fatG, reason: `Match your expenditure of ${tdee} kcal.` });
  assert.ok(proposed.ok && proposed.data.status === 'proposed' && proposed.data.carbsG > 0);
  assert.deepEqual(await callTool(host, token, AGENT_TOOL.submitEvaluation, valid), { ok: true, data: { status: 'accepted' } });
  const during = (await statusOf(user.token)).evaluation!;
  assert.deepEqual([during.status, during.live], ['done', true], 'enviada con su run en marcha: la pantalla sigue sondeando');
  await done(user.daemon!, run);
  assert.equal(host.runs.get(user.userId, principal.run!.id)?.status, RUN_STATUS.done);

  const shown = (await statusOf(user.token)).evaluation!;
  assert.deepEqual([shown.status, shown.live], ['done', false]);
  assert.deepEqual(shown.ai, { model: REPORTED_MODEL, provider: 'firstParty' });
  assert.equal(shown.evaluation!.summary, valid.summary);
  assert.deepEqual(
    shown.proposals.map((p) => [p.kind, p.status, p.kind === 'targets' ? p.payload.kcal : null]),
    [['targets', 'proposed', tdee]],
  );
  const seen = { updatedAt: shown.proposals[0]!.updatedAt };
  assert.equal((await send(user.token, 'POST', `/api/weekly/proposals/${shown.proposals[0]!.id}/confirm`)).status, 400, 'sin la versión vista');
  const confirmed = await send(user.token, 'POST', `/api/weekly/proposals/${shown.proposals[0]!.id}/confirm`, seen);
  assert.equal(confirmed.status, 200);
  const goal = (await confirmed.json()) as GoalResponse;
  assert.deepEqual([goal.targets?.kcal, goal.targets?.source], [tdee, 'ai']);
  assert.equal((await send(user.token, 'POST', `/api/weekly/proposals/${shown.proposals[0]!.id}/confirm`, seen)).status, 409, 'una vez');
  assert.equal((await send(user.token, 'POST', `/api/weekly/proposals/${shown.proposals[0]!.id}/dismiss`, seen)).status, 409);
  assert.equal((await send(user.token, 'POST', `/api/weekly/${view.id}/report`)).status, 204);
  assert.equal((await send(user.token, 'POST', `/api/weekly/${view.id}/report`)).status, 404, 'informar, una vez');
  assert.deepEqual([(await statusOf(user.token)).evaluation!.reported, audits(user.userId, 'ai.report').length], [true, 1]);
  assert.equal((await send(testUser('weekly-e2e-other').token, 'POST', `/api/weekly/proposals/${shown.proposals[0]!.id}/dismiss`, seen)).status, 404, 'solo el titular');
});

test('pedirla: semana cerrada y en lunes, cupo diario, sin runner a la vista', async () => {
  const user = await weeklyUser('weekly-request');
  assert.deepEqual(await (await requestWeek(user.token, THIS_WEEK)).json(), { error: 'week_open' });
  assert.equal((await requestWeek(user.token, addDays(LAST_WEEK, 1))).status, 400, 'el lunes de la semana');
  assert.equal((await get(user.token, '/api/weekly?week=ayer')).status, 400);
  assert.equal((await get(user.token, '/api/weekly')).status, 200, 'por defecto, la última cerrada');
  assert.equal((await requestWeek(user.token)).status, 202);
  const quota = await requestWeek(user.token, addDays(LAST_WEEK, -7));
  assert.deepEqual([quota.status, await quota.json()], [429, { error: 'quota' }]);

  const idle = await weeklyUser('weekly-no-runner', { daemon: false });
  assert.equal((await statusOf(idle.token)).blocked, 'no_runner');
  assert.deepEqual(await (await requestWeek(idle.token)).json(), { error: 'no_runner' });
});

test('sin evaluación se re-encola una vez y luego falla a la vista; el botón la reabre de cero', async () => {
  const user = await weeklyUser('weekly-requeue');
  const view = (await (await requestWeek(user.token)).json()) as WeeklyEvaluationView;
  const first = await claim(host, user.daemon!);
  await callTool(host, first.token, AGENT_TOOL.getMetricsBundle);
  await done(user.daemon!, first.run);
  const second = await claim(host, user.daemon!);
  assert.ok(second.run.segment === 2 && second.run.prompt.includes(`${AGENT_TOOL.submitEvaluation} was never called successfully`));
  await done(user.daemon!, second.run);
  const run = host.runs.get(user.userId, first.principal.run!.id)!;
  assert.deepEqual([run.status, run.error], [RUN_STATUS.failed, AGENT_RUN_ERRORS.noEvaluation]);
  assert.equal((await statusOf(user.token)).evaluation?.status, 'failed');

  ageQuota(user.userId);
  const reopened = (await (await requestWeek(user.token)).json()) as WeeklyEvaluationView;
  assert.deepEqual([reopened.id, reopened.status], [view.id, 'evaluating']);
  const row = getWeeklyEvaluation(user.userId, view.id)!;
  assert.deepEqual([row.sent, row.requeued, row.attempts, row.runId === first.principal.run!.id], [null, false, 0, false]);
});

test('pasado su tope sin informe, el kit cierra el run como failed y la evaluación falla a la vista', async () => {
  const user = await weeklyUser('weekly-timeout');
  await requestWeek(user.token);
  const { token, principal } = await claim(host, user.daemon!);
  assert.ok((await callTool(host, token, AGENT_TOOL.getMetricsBundle)).ok);
  assert.equal(host.sweep(Date.now() + AGENT_KIND.weekly.timeoutMs + RUN_SEGMENT_GRACE_MS + 1).timedOut, 1);
  const run = host.runs.get(user.userId, principal.run!.id)!;
  assert.deepEqual([run.status, run.error], [RUN_STATUS.failed, RH_CLOSE_REASON.timeout]);
  assert.equal((await statusOf(user.token)).evaluation?.status, 'failed');
});

test('sin latido el barrido lo pasa a lost: sigue trabajando (la evaluación no falla, su token vale) y su latido lo reabre', async () => {
  const user = await weeklyUser('weekly-lost');
  await requestWeek(user.token);
  const { run, token, principal } = await claim(host, user.daemon!);
  assert.equal(host.sweep(Date.now() + RUN_HEARTBEAT_TIMEOUT_MS + 1).lost, 1);
  assert.equal(host.runs.get(user.userId, principal.run!.id)?.status, RUN_STATUS.lost);
  const { evaluation } = await statusOf(user.token);
  assert.deepEqual([evaluation?.status, evaluation?.live], ['evaluating', true]);
  assert.ok((await callTool(host, token, AGENT_TOOL.getMetricsBundle)).ok);
  user.daemon!.lease(run.id, { segment: run.segment });
  assert.equal(host.runs.get(user.userId, principal.run!.id)?.status, RUN_STATUS.running);
});

test('confirmar: solo de una hecha de la última semana cerrada, en la versión vista y con el tope de paso', async () => {
  const user = await weeklyUser('weekly-confirm', { daemon: false });
  assert.equal((await send(user.token, 'PUT', '/api/metrics/goal', { kind: 'bulk', ratePctPerWeek: 0.25 })).status, 204);
  const week = (await (await get(user.token, '/api/metrics/week')).json()) as WeekBundle;
  const tdee = week.fields.tdee!.value.kcal!;
  const { weightKg } = (week.fields.nextTargets ?? week.fields.targets)!.value;
  // grasa sobre su mínimo (0,6 g/kg y el 20 % de las kcal) hasta el gasto + 300
  const macros = { proteinG: Math.round(weightKg * 1.8), fatG: Math.ceil(Math.max(weightKg * 0.6, ((tdee + 300) * 0.2) / 9)) + 5 };
  assert.equal((await send(user.token, 'PUT', '/api/metrics/targets', { kcal: tdee, ...macros })).status, 200, 'los vigentes: el gasto');
  const proposal = (evaluationId: number, kcal: number, subject = '', hevyDerived = false) => {
    upsertWeeklyProposal(user.userId, { evaluationId, kind: 'targets', subject, payload: { kcal, ...macros, carbsG: 0, reason: 'r' }, hevyDerived });
    return listWeeklyProposals(user.userId, evaluationId).find((p) => p.subject === subject)!;
  };
  const decide = (row: { id: number; updatedAt: Date }, action = 'confirm', updatedAt = row.updatedAt.getTime()) =>
    send(user.token, 'POST', `/api/weekly/proposals/${row.id}/${action}`, { updatedAt });
  const doneWeek = (weekStart: string) => {
    const row = createWeeklyEvaluation(user.userId, weekStart, 'button')!;
    assert.ok(saveWeeklyEvaluationResult(user.userId, row.id, { schema: 'weekly_eval/1', summary: 'ok', scores: [], findings: [], recommendations: [] }, { model: null, provider: null }));
    return row.id;
  };

  const last = doneWeek(LAST_WEEK);
  const step = proposal(last, tdee + 250);
  assert.deepEqual(await (await decide(step)).json(), { error: 'targets', issues: ['kcal_step'] }, 'más de 150 kcal de los vigentes, aunque el volumen lo admita');
  assert.equal(proposal(last, tdee, 'hevy', true).hevyDerived, true);
  assert.equal(proposal(last, tdee, 'hevy').hevyDerived, true, 'sustituirla no le quita lo que vio de hevy');
  const near = proposal(last, tdee + 100, 'near');
  assert.equal((await decide(near, 'confirm', near.updatedAt.getTime() - 1)).status, 409, 'otra versión que la vista');
  assert.equal((await decide(near)).status, 200);

  const older = doneWeek(addDays(LAST_WEEK, -7));
  const old = proposal(older, tdee + 100);
  assert.equal((await decide(old)).status, 409, 'la de una semana anterior ya no se aplica');
  assert.equal((await decide(old, 'dismiss')).status, 200, 'pero se descarta');

  const failed = createWeeklyEvaluation(user.userId, addDays(LAST_WEEK, -14), 'button')!;
  const orphan = proposal(failed.id, tdee + 100);
  moveWeeklyEvaluation(user.userId, failed.id, ['evaluating'], 'failed');
  assert.equal((await decide(orphan)).status, 409, 'ni la de una fallida');
});

test('una propuesta que el agente sustituye tras verla no se confirma, y lo informado ya no cambia', async () => {
  const user = await weeklyUser('weekly-stale');
  await requestWeek(user.token);
  const { token } = await claim(host, user.daemon!);
  const sent = await callTool(host, token, AGENT_TOOL.getMetricsBundle);
  assert.ok(sent.ok);
  const bundle = sent.data.bundle as WeekBundle;
  const tdee = bundle.fields.tdee!.value.kcal!;
  const { weightKg } = (bundle.fields.nextTargets ?? bundle.fields.targets)!.value;
  const targets = { kcal: tdee, protein_g: Math.round(weightKg * 1.8), fat_g: Math.ceil(Math.max(weightKg * 0.6, (tdee * 0.2) / 9)) + 5, reason: 'Match it.' };
  assert.ok((await callTool(host, token, AGENT_TOOL.submitEvaluation, evaluationFrom(bundle))).ok);
  assert.ok((await callTool(host, token, AGENT_TOOL.proposeTargets, targets)).ok, 'tras enviar la evaluación');
  const first = (await statusOf(user.token)).evaluation!;
  assert.ok(first.live && first.proposals.length === 1, 'se ve sin recargar: el run sigue');
  assert.ok((await callTool(host, token, AGENT_TOOL.proposeTargets, { ...targets, fat_g: targets.fat_g + 1 })).ok, 'la sustituye');
  const seen = first.proposals[0]!;
  assert.equal((await send(user.token, 'POST', `/api/weekly/proposals/${seen.id}/confirm`, { updatedAt: seen.updatedAt })).status, 409);
  const now = (await statusOf(user.token)).evaluation!.proposals[0]!;
  assert.ok(now.kind === 'targets' && now.updatedAt > seen.updatedAt && now.payload.fatG === targets.fat_g + 1, 'la de ahora, con su versión');

  assert.equal((await send(user.token, 'POST', `/api/weekly/${first.id}/report`)).status, 204);
  const late = await callTool(host, token, AGENT_TOOL.submitEvaluation, { ...evaluationFrom(bundle), summary: 'Something else.' });
  assert.ok(!late.ok && late.text.includes('reported'), 'informada, no se reescribe');
  assert.equal((await statusOf(user.token)).evaluation!.evaluation!.summary, evaluationFrom(bundle).summary);
});

test(`tras ${WEEKLY.maxAttempts} envíos rechazados no hay más intentos, y el run falla sin re-encolarse`, async () => {
  const user = await weeklyUser('weekly-attempts');
  await requestWeek(user.token);
  const { run, token, principal } = await claim(host, user.daemon!);
  const sent = await callTool(host, token, AGENT_TOOL.getMetricsBundle);
  assert.ok(sent.ok);
  const bad = { ...evaluationFrom(sent.data.bundle), summary: 'You burned 98765 kcal.' };
  for (let i = 0; i < WEEKLY.maxAttempts; i++) assert.equal((await callTool(host, token, AGENT_TOOL.submitEvaluation, bad)).ok, false);
  const last = await callTool(host, token, AGENT_TOOL.submitEvaluation, evaluationFrom(sent.data.bundle));
  assert.ok(!last.ok && last.text.includes('no attempts left'));
  await done(user.daemon!, run);
  assert.deepEqual([host.runs.get(user.userId, principal.run!.id)?.status, (await statusOf(user.token)).evaluation?.status], [RUN_STATUS.failed, 'failed']);
});

test('el lunes: desde las 06:00 de su zona, la semana anterior de quien lo pidió, una vez; bajo on_demand, nada (solo el botón)', async () => {
  const user = await weeklyUser('weekly-monday');
  getDb().update(users).set({ timezone: 'UTC' }).where(eq(users.id, user.userId)).run();
  const monday = Date.parse(`${addDays(THIS_WEEK, 7)}T07:00:00Z`);
  const evaluations = () => getDb().select().from(weeklyEvaluation).where(eq(weeklyEvaluation.userId, user.userId)).all();

  assert.equal(scheduleWeeklyEvaluations(monday), 0, 'sin la petición fija, nada');
  assert.equal((await send(user.token, 'PUT', '/api/weekly/standing', { enabled: true })).status, 204);
  assert.equal((await statusOf(user.token)).standing, true);

  process.env.HEVY_AI_APPROVAL = 'on_demand';
  assert.equal(scheduleWeeklyEvaluations(monday), 0);
  assert.deepEqual(evaluations(), [], 'bajo on_demand no se programa');
  assert.equal((await statusOf(user.token)).scheduled, false);
  assert.equal((await send(user.token, 'PUT', '/api/weekly/standing', { enabled: true })).status, 409, 'ni se puede pedir');
  delete process.env.HEVY_AI_APPROVAL;

  assert.equal(scheduleWeeklyEvaluations(monday - 2 * 60 * 60_000), 0, 'a las 05:00, aún no');
  assert.equal(scheduleWeeklyEvaluations(monday + DAY_MS), 0, 'el martes, no');
  assert.equal(scheduleWeeklyEvaluations(monday), 1);
  assert.equal(scheduleWeeklyEvaluations(monday + 30 * 60_000), 0, 'el siguiente tick no la vuelve a pedir ni a contar');
  assert.deepEqual(
    evaluations().map((row) => [row.weekStart, row.trigger]),
    [[THIS_WEEK, 'scheduled']],
  );
  assert.equal(audits(user.userId, 'ai.weekly').length, 1);

  // una fallida no la reintenta el lunes
  const row = evaluations()[0]!;
  host.runs.cancel(user.userId, row.runId!);
  assert.equal(getWeeklyEvaluation(user.userId, row.id)?.status, 'failed');
  assert.equal(scheduleWeeklyEvaluations(monday + 60 * 60_000), 0);
  assert.equal(getWeeklyEvaluation(user.userId, row.id)?.status, 'failed');
  assert.equal((await send(user.token, 'PUT', '/api/weekly/standing', { enabled: false })).status, 204);
  assert.equal((await statusOf(user.token)).standing, false);
});

test('on_demand deja el botón', async () => {
  process.env.HEVY_AI_APPROVAL = 'on_demand';
  const user = await weeklyUser('weekly-on-demand');
  assert.equal((await requestWeek(user.token)).status, 202);
});

test('retirar la ia purga revisiones, propuestas y la petición fija; los objetivos que el titular aceptó se quedan', async () => {
  const user = await weeklyUser('weekly-ai-purge');
  assert.equal((await send(user.token, 'PUT', '/api/weekly/standing', { enabled: true })).status, 204);
  await requestWeek(user.token);
  const { run, token } = await claim(host, user.daemon!);
  const sent = await callTool(host, token, AGENT_TOOL.getMetricsBundle);
  assert.ok(sent.ok);
  const base = (sent.data.bundle.fields.nextTargets ?? sent.data.bundle.fields.targets).value;
  const targets = { kcal: Math.round(base.kcal), protein_g: Math.round(base.weightKg * 1.8), fat_g: Math.ceil(Math.max(base.weightKg * 0.6, (base.kcal * 0.2) / 9)) + 5, reason: 'Keep going.' };
  assert.ok((await callTool(host, token, AGENT_TOOL.proposeTargets, targets)).ok);
  assert.ok((await callTool(host, token, AGENT_TOOL.submitEvaluation, evaluationFrom(sent.data.bundle))).ok);
  await done(user.daemon!, run);
  const proposal = (await statusOf(user.token)).evaluation!.proposals[0]!;
  assert.equal((await send(user.token, 'POST', `/api/weekly/proposals/${proposal.id}/confirm`, { updatedAt: proposal.updatedAt })).status, 200);

  assert.equal((await send(user.token, 'POST', '/api/consents/withdraw', { kind: 'ai_processing' })).status, 204);
  assert.deepEqual(audits(user.userId, 'ai.purge').map((row) => [row.counts?.weeklyEvaluations, row.counts?.weeklyProposals, row.counts?.optIns]), [[1, 1, 1]]);
  assert.deepEqual([(await statusOf(user.token)).evaluation, (await statusOf(user.token)).standing], [null, false]);
  assert.equal(getDb().select().from(userGoal).where(eq(userGoal.userId, user.userId)).get()?.targets?.source, 'ai');
});

test('desconectar hevy borra las revisiones y propuestas que vieron hevy y vacía los objetivos que salieron de ellas', async () => {
  const user = await weeklyUser('weekly-hevy-purge');
  connectHevyRow(user.userId);
  const seen = (await (await requestWeek(user.token)).json()) as WeeklyEvaluationView;
  markWeeklyEvaluationHevyDerived(user.userId, seen.id);
  getDb()
    .insert(weeklyProposal)
    .values({ userId: user.userId, evaluationId: seen.id, kind: 'routine_change', subject: 'r:e', payload: { routineId: 'r', routineTitle: null, exerciseId: 'e', exerciseTitle: null, weightKg: 60, repMin: null, repMax: null, restSeconds: null, reason: 'r', baseUpdatedAt: null }, hevyDerived: true, createdAt: new Date(), updatedAt: new Date() })
    .run();
  saveUserTargets(user.userId, { kcal: 2400, proteinG: 150, fatG: 70, carbsG: 292.5, source: 'ai', setAt: Date.now() }, true);
  ageQuota(user.userId);
  const clean = (await (await requestWeek(user.token, addDays(LAST_WEEK, -7))).json()) as WeeklyEvaluationView;
  assert.ok(totalOf(hevyDerivedCounts(user.userId)) >= 3);

  assert.equal((await send(user.token, 'POST', '/api/hevy/disconnect')).status, 204);
  assert.equal(totalOf(hevyDerivedCounts(user.userId)), 0, 'ninguna fila hevy_derived');
  assert.deepEqual(
    getDb().select({ id: weeklyEvaluation.id }).from(weeklyEvaluation).where(eq(weeklyEvaluation.userId, user.userId)).all(),
    [{ id: clean.id }],
    'la que no vio hevy se queda',
  );
  const goal = getDb().select().from(userGoal).where(eq(userGoal.userId, user.userId)).get()!;
  assert.deepEqual([goal.kind, goal.targets], ['maintain', null], 'el objetivo se queda, los objetivos se vacían');
});
