// la evaluación de un entreno contra el host falso: de punta a punta (pedirla por su id en el cuerpo, el run con su
// prompt y sus tools, el bundle enviado con su hash, el lint rechazando ids y números inventados, informar), idempotente
// por entreno y con cupo de una al día, la puerta de ia de hevy (bajo none solo el responsable; sin hevy conectado,
// tampoco; bajo on_demand solo el botón), el re-encolado, el fallo a la vista y su reapertura con el botón, las
// evaluaciones previas, un run que se queda sin la puerta en cola, el feed en vivo y una pregunta al titular
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { and, eq } from 'drizzle-orm';
import { QUESTION_STATUS, RUN_STATUS } from '@platform/runner-host';
import type { FakeDaemon } from '@platform/runner-host/testing';
import { AGENT_RUN_EVENT_KIND, V0_RESULT_STATUS } from '@platform/runner-protocol';
import { addDays, DEFAULT_TIMEZONE, localDate, weekStartOf, type AgentRunFeed, type WorkoutBundle, type WorkoutEvaluationsResponse, type WorkoutEvaluationView } from '@jevi/contracts';
import { syntheticHistory } from '@jevi/metrics';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import { auditLog, hevyWorkout } from '../db/schema.js';
import { listHevyWorkouts } from '../queries/hevy.js';
import { getWorkoutEvaluation } from '../queries/workout.js';
import type { AgentExt } from '../services/agent/host.js';
import { testUser } from '../testing/hevy-env.js';
import { agentTestEnv, callTool, claim, confirmedDaemon, connectHevyRow, grantAiConsent, toolNames, type AgentTestHost } from '../testing/agent-env.js';
import { storeHistory } from '../testing/metrics-env.js';
import { AGENT_FEED_LIMIT, AGENT_KIND, AGENT_MCP, AGENT_RUN_ERRORS, AGENT_TOOL, SESSION_COOKIE, WORKOUT, type AuditAction } from '../constants.js';

const env = agentTestEnv('jevi-workouts-');
after(() => {
  delete process.env.HEVY_AI_APPROVAL;
  delete process.env.HEVY_AI_OWNER_SUBS;
  env.cleanup();
});
afterEach(() => {
  process.env.HEVY_AI_APPROVAL = 'standing';
  delete process.env.HEVY_AI_OWNER_SUBS;
});
process.env.HEVY_AI_APPROVAL = 'standing';
const host: AgentTestHost = env.host;

const WEEKS = 6;
const DAY_MS = 86_400_000;
const REPORTED_MODEL = 'claude-sonnet-4-5';
const TOOL_PREFIX = `mcp__${AGENT_MCP.serverName}__`;
const today = () => localDate(Date.now(), DEFAULT_TIMEZONE);
const history = syntheticHistory({ seed: 5, start: addDays(weekStartOf(today()), -WEEKS * 7), weeks: WEEKS, profile: { sex: 'female', birthYear: 1992, heightCm: 168 } });

const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });
const statusOf = async (token: string, query = '') => (await (await app.request(`/api/workouts/evaluations${query}`, { headers: cookie(token) })).json()) as WorkoutEvaluationsResponse;
const requestWorkout = (token: string, workoutId: string) => send(token, 'POST', '/api/workouts/evaluations', { workoutId });
const audits = (userId: number, action: AuditAction) => getDb().select().from(auditLog).where(and(eq(auditLog.userId, userId), eq(auditLog.action, action))).all();
const done = (daemon: FakeDaemon<AgentExt>, run: { id: string; segment: number }) => daemon.result(run.id, { segment: run.segment, status: V0_RESULT_STATUS.done, result: 'ok', model: REPORTED_MODEL });
// el cupo diario ya pasó
const ageQuota = (userId: number) =>
  getDb()
    .update(auditLog)
    .set({ at: new Date(Date.now() - 2 * DAY_MS) })
    .where(and(eq(auditLog.userId, userId), eq(auditLog.action, 'ai.workout')))
    .run();

// titular con historial de hevy (conexión activa), ia y una máquina confirmada; sus entrenos, del más reciente al más antiguo
async function workoutUser(sub: string, { daemon = true, hevy = true } = {}) {
  const user = testUser(sub);
  grantAiConsent(user.userId);
  storeHistory(user.userId, history);
  if (hevy) connectHevyRow(user.userId);
  const workouts = listHevyWorkouts(user.userId, WORKOUT.priorEvaluations + 2).map((w) => w.id);
  return { ...user, workouts, daemon: daemon ? await confirmedDaemon(host, user.userId) : null };
}

// lo que el agente escribiría citando solo el bundle enviado
const evaluationFrom = (bundle: WorkoutBundle) => ({
  summary: `You did ${bundle.fields.workout!.value.exercises} exercises in ${bundle.fields.workout!.value.durationMin} minutes.`,
  scores: bundle.fields.anchors.map((a) => ({ dimension: a.value.dimension, score: a.value.score })),
  findings: [{ text: 'A steady session.', evidence: ['workout'] }],
  recommendations: [{ text: 'Keep the same rest times.', success_metric: 'Same working sets next session', evidence: ['workout', bundle.fields.anchors[0]!.id] }],
});

test('de punta a punta: el run lee el bundle del entreno, el lint rechaza lo inventado y el titular la ve e informa', async () => {
  const user = await workoutUser('workout-e2e');
  const [workoutId] = user.workouts;
  assert.deepEqual(await statusOf(user.token), { standing: false, scheduled: true, blocked: null, evaluations: [] });
  const requested = await requestWorkout(user.token, workoutId!);
  assert.equal(requested.status, 202);
  const view = (await requested.json()) as WorkoutEvaluationView;
  assert.deepEqual([view.workoutId, view.trigger, view.status, view.evaluation, view.live, view.question], [workoutId, 'button', 'evaluating', null, true, null]);
  assert.equal(((await (await requestWorkout(user.token, workoutId!)).json()) as WorkoutEvaluationView).id, view.id, 'el mismo entreno devuelve la misma');
  assert.equal(audits(user.userId, 'ai.workout').length, 1, 'y no gasta cupo');

  const { run, token, principal } = await claim(host, user.daemon!);
  assert.deepEqual([principal.run!.kind, principal.run!.subjectKind, principal.run!.hevyDerived], ['workout', 'workout', true], 'su sujeto es de hevy: nace marcado');
  assert.ok(run.prompt.includes('workout/1') && run.prompt.includes(AGENT_TOOL.submitWorkoutEvaluation) && run.prompt.includes(AGENT_TOOL.askUser));
  assert.deepEqual([run.policy.toolset.platformTools, toolNames(host, token)], [AGENT_KIND.workout.tools, AGENT_KIND.workout.tools]);
  const early = await callTool(host, token, AGENT_TOOL.submitWorkoutEvaluation, { summary: 'ok', scores: [], findings: [], recommendations: [] });
  assert.ok(!early.ok && early.text.includes(AGENT_TOOL.getWorkoutBundle), 'antes, el bundle');

  const sent = await callTool(host, token, AGENT_TOOL.getWorkoutBundle);
  assert.ok(sent.ok);
  const bundle = sent.data.bundle as WorkoutBundle;
  assert.deepEqual([bundle.fields.workout?.value.id, bundle.hevy_derived], [workoutId, true]);
  assert.equal(getWorkoutEvaluation(user.userId, view.id)?.bundleHash, bundle.hash, 'se guarda el hash de lo enviado');
  assert.deepEqual(await callTool(host, token, AGENT_TOOL.getPriorWorkoutEvaluations), { ok: true, data: { evaluations: [] } });

  const valid = evaluationFrom(bundle);
  const invented = await callTool(host, token, AGENT_TOOL.submitWorkoutEvaluation, { ...valid, findings: [{ text: 'Sleep was short.', evidence: ['sleep'] }] });
  assert.ok(!invented.ok && invented.text.includes('findings[0].evidence[0]: unknown_id') && invented.text.includes(`${WORKOUT.maxAttempts - 1} attempts left`), 'un id inventado');
  const number = await callTool(host, token, AGENT_TOOL.submitWorkoutEvaluation, { ...valid, summary: 'You lifted 98765 kg.' });
  assert.ok(!number.ok && number.text.includes('summary number #1: number') && !number.text.includes('98765'), 'un número inventado, sin su valor');
  assert.deepEqual(await callTool(host, token, AGENT_TOOL.submitWorkoutEvaluation, valid), { ok: true, data: { status: 'accepted' } });
  await done(user.daemon!, run);
  assert.equal(host.runs.get(user.userId, principal.run!.id)?.status, RUN_STATUS.done);

  const [shown] = (await statusOf(user.token)).evaluations;
  assert.deepEqual((await statusOf(user.token, `?workout=${shown!.workoutId}`)).evaluations, [shown]);
  assert.deepEqual((await statusOf(user.token, '?workout=otro')).evaluations, []);
  assert.deepEqual([shown!.status, shown!.live, shown!.evaluation?.schema, shown!.evaluation?.summary], ['done', false, 'workout_eval/1', valid.summary]);
  assert.deepEqual(shown!.ai, { model: REPORTED_MODEL, provider: 'firstParty' });
  assert.equal((await send(testUser('workout-e2e-other').token, 'POST', `/api/workouts/evaluations/${view.id}/report`)).status, 404, 'solo el titular');
  assert.equal((await send(user.token, 'POST', `/api/workouts/evaluations/${view.id}/report`)).status, 204);
  assert.equal((await send(user.token, 'POST', `/api/workouts/evaluations/${view.id}/report`)).status, 404, 'informar, una vez');
  assert.deepEqual([(await statusOf(user.token)).evaluations[0]!.reported, audits(user.userId, 'ai.report').length], [true, 1]);
  const late = await callTool(host, token, AGENT_TOOL.submitWorkoutEvaluation, valid);
  assert.equal(late.ok, false, 'informada (y el token revocado): ya no cambia');

  // la siguiente, pasado el cupo, ve la anterior
  ageQuota(user.userId);
  assert.equal((await requestWorkout(user.token, user.workouts[1]!)).status, 202);
  const next = await claim(host, user.daemon!);
  const prior = await callTool(host, next.token, AGENT_TOOL.getPriorWorkoutEvaluations);
  assert.ok(prior.ok && prior.data.evaluations.length === 1 && prior.data.evaluations[0].evaluation.summary === valid.summary);
});

test('pedirla: el id del entreno va en el cuerpo, uno al día, sin runner a la vista', async () => {
  const user = await workoutUser('workout-request');
  assert.equal((await send(user.token, 'POST', '/api/workouts/evaluations', {})).status, 400);
  assert.equal((await send(user.token, 'POST', '/api/workouts/evaluations', { workoutId: 'x'.repeat(65) })).status, 400);
  assert.equal((await requestWorkout(user.token, 'no-such-workout')).status, 404);
  assert.equal((await requestWorkout(testUser('workout-request-other').token, user.workouts[0]!)).status, 404, 'el entreno de otro titular no existe');
  const [, , deleted, bare] = user.workouts;
  const owned = (id: string) => and(eq(hevyWorkout.userId, user.userId), eq(hevyWorkout.id, id));
  getDb().update(hevyWorkout).set({ deletedAt: new Date() }).where(owned(deleted!)).run();
  getDb().update(hevyWorkout).set({ payloadJson: null }).where(owned(bare!)).run();
  assert.equal((await requestWorkout(user.token, deleted!)).status, 404, 'uno borrado en hevy no se evalúa');
  assert.equal((await requestWorkout(user.token, bare!)).status, 404, 'ni uno sin payload');

  const create = host.runs.create;
  host.runs.create = () => {
    throw new Error('host caído');
  };
  assert.equal((await requestWorkout(user.token, user.workouts[0]!)).status, 500);
  host.runs.create = create;
  assert.equal(audits(user.userId, 'ai.workout').length, 0, 'un run que no se crea no gasta el cupo');
  assert.equal(getWorkoutEvaluation(user.userId, (await statusOf(user.token)).evaluations[0]!.id)?.status, 'failed');
  assert.equal((await requestWorkout(user.token, user.workouts[0]!)).status, 202, 'y el botón la reabre');
  const quota = await requestWorkout(user.token, user.workouts[1]!);
  assert.deepEqual([quota.status, await quota.json()], [429, { error: 'quota' }]);
  assert.equal(audits(user.userId, 'ai.workout').length, 1);

  const idle = await workoutUser('workout-no-runner', { daemon: false });
  assert.equal((await statusOf(idle.token)).blocked, 'no_runner');
  assert.deepEqual(await (await requestWorkout(idle.token, idle.workouts[0]!)).json(), { error: 'no_runner' });
  const noConsent = testUser('workout-no-consent', { consent: false });
  assert.equal((await app.request('/api/workouts/evaluations', { headers: cookie(noConsent.token) })).status, 403, 'bajo el consentimiento de salud');
});

test('la puerta de ia de hevy: bajo none solo el responsable; sin hevy conectado, nadie; bajo on_demand solo el botón', async () => {
  process.env.HEVY_AI_APPROVAL = 'none';
  process.env.HEVY_AI_OWNER_SUBS = 'workout-gate-owner';
  const stranger = await workoutUser('workout-gate-user');
  assert.equal((await statusOf(stranger.token)).blocked, 'hevy_gate');
  const closed = await requestWorkout(stranger.token, stranger.workouts[0]!);
  assert.deepEqual([closed.status, await closed.json()], [403, { error: 'hevy_gate' }]);
  assert.deepEqual([audits(stranger.userId, 'ai.workout').length, host.runs.list(stranger.userId).length], [0, 0], 'ni cupo ni run');
  const owner = await workoutUser('workout-gate-owner');
  assert.equal((await requestWorkout(owner.token, owner.workouts[0]!)).status, 202, 'el responsable sí');

  process.env.HEVY_AI_APPROVAL = 'standing';
  const unlinked = await workoutUser('workout-gate-unlinked', { hevy: false });
  assert.deepEqual(await (await requestWorkout(unlinked.token, unlinked.workouts[0]!)).json(), { error: 'hevy_gate' }, 'sin hevy conectado');

  process.env.HEVY_AI_APPROVAL = 'on_demand';
  const pressed = await workoutUser('workout-gate-on-demand');
  assert.equal((await send(pressed.token, 'PUT', '/api/workouts/standing', { enabled: true })).status, 409, 'on_demand: sin petición fija');
  assert.equal((await send(pressed.token, 'PUT', '/api/workouts/standing', { enabled: false })).status, 204);
  assert.deepEqual([(await statusOf(pressed.token)).scheduled, (await statusOf(pressed.token)).blocked], [false, null]);
  assert.equal((await requestWorkout(pressed.token, pressed.workouts[0]!)).status, 202, 'el botón es la aprobación de on_demand');
});

test('un run en cola que se queda sin la puerta no se reclama; cancelado, su evaluación falla a la vista', async () => {
  const user = await workoutUser('workout-gate-queued');
  const view = (await (await requestWorkout(user.token, user.workouts[0]!)).json()) as WorkoutEvaluationView;
  connectHevyRow(user.userId, 'broken');
  assert.equal((await user.daemon!.claim()).run, null, 'choose lo declina');
  host.runs.cancel(user.userId, view.runId!);
  assert.equal(getWorkoutEvaluation(user.userId, view.id)?.status, 'failed');
});

test('sin evaluación se re-encola una vez y luego falla a la vista; el botón la reabre de cero', async () => {
  const user = await workoutUser('workout-requeue');
  const view = (await (await requestWorkout(user.token, user.workouts[0]!)).json()) as WorkoutEvaluationView;
  const first = await claim(host, user.daemon!);
  await callTool(host, first.token, AGENT_TOOL.getWorkoutBundle);
  await done(user.daemon!, first.run);
  const second = await claim(host, user.daemon!);
  assert.ok(second.run.segment === 2 && second.run.prompt.includes(`${AGENT_TOOL.submitWorkoutEvaluation} was never called successfully`));
  await done(user.daemon!, second.run);
  const run = host.runs.get(user.userId, first.principal.run!.id)!;
  assert.deepEqual([run.status, run.error], [RUN_STATUS.failed, AGENT_RUN_ERRORS.noEvaluation]);
  assert.equal((await statusOf(user.token)).evaluations[0]?.status, 'failed');

  ageQuota(user.userId);
  const reopened = (await (await requestWorkout(user.token, user.workouts[0]!)).json()) as WorkoutEvaluationView;
  assert.deepEqual([reopened.id, reopened.status, reopened.trigger], [view.id, 'evaluating', 'button']);
  const row = getWorkoutEvaluation(user.userId, view.id)!;
  assert.deepEqual([row.sent, row.requeued, row.attempts, row.runId === first.principal.run!.id], [null, false, 0, false]);
});

test('el feed en vivo por runs.events: las últimas tool calls, solo las de jevi de su clase y por nombre, nunca un body', async () => {
  const user = await workoutUser('workout-feed');
  const view = (await (await requestWorkout(user.token, user.workouts[0]!)).json()) as WorkoutEvaluationView;
  const { run } = await claim(host, user.daemon!);
  const call = (seq: number, tool: string, body = '{"weightKg":98765}') => ({ seq, kind: AGENT_RUN_EVENT_KIND.tool, tool, body });
  const last = AGENT_FEED_LIMIT + 3;
  const events = [
    call(1, `${TOOL_PREFIX}${AGENT_TOOL.getPriorWorkoutEvaluations}`),
    { seq: 2, kind: AGENT_RUN_EVENT_KIND.text, tool: null, body: 'You lifted 98765 kg today' },
    ...Array.from({ length: AGENT_FEED_LIMIT }, (_, i) => call(i + 3, `${TOOL_PREFIX}${AGENT_TOOL.getWorkoutBundle}`)),
    call(last, 'Read', '/home/user/.ssh/id_ed25519'),
  ];
  assert.equal(user.daemon!.events(run.id, { segment: run.segment, events }).accepted, events.length);
  const res = await app.request(`/api/agent/runs/${view.runId}/feed`, { headers: cookie(user.token) });
  const raw = await res.clone().text();
  const feed = (await res.json()) as AgentRunFeed;
  assert.deepEqual([feed.status, feed.live], [RUN_STATUS.running, true]);
  assert.deepEqual(
    feed.tools,
    Array.from({ length: last - 4 }, (_, i) => ({ seq: i + 4, tool: AGENT_TOOL.getWorkoutBundle })),
    'las AGENT_FEED_LIMIT últimas tool calls, sin la de fuera de jevi',
  );
  assert.ok(!raw.includes('98765') && !raw.includes('ssh') && !raw.includes('Read'), 'ni argumentos, ni prosa, ni otras tools');
  assert.equal((await app.request(`/api/agent/runs/${view.runId}/feed`, { headers: cookie(testUser('workout-feed-other').token) })).status, 404, 'solo el titular');
});

test('con el host falso el agente pregunta: el run espera, el titular contesta y el segmento siguiente lee la respuesta', async () => {
  const user = await workoutUser('workout-ask');
  const view = (await (await requestWorkout(user.token, user.workouts[0]!)).json()) as WorkoutEvaluationView;
  const first = await claim(host, user.daemon!);
  const options = [
    { id: 'tired', label: 'Cansado' },
    { id: 'time', label: 'Sin tiempo' },
  ];
  const asked = await callTool(host, first.token, AGENT_TOOL.askUser, { kind: 'choice', text: '¿Por qué cortaste la sesión?', options });
  assert.ok(asked.ok, JSON.stringify(asked));
  const questionId = asked.data.questionId as number;
  assert.equal(host.questions.get(user.userId, questionId)?.runId, view.runId, 'guardada en el host instalado');
  assert.ok(!toolNames(host, first.token).includes(AGENT_TOOL.askUser), 'una por run');
  await done(user.daemon!, first.run);
  assert.equal(host.runs.get(user.userId, view.runId!)?.status, RUN_STATUS.waiting);
  const [waiting] = (await statusOf(user.token)).evaluations;
  assert.deepEqual([waiting!.question?.id, waiting!.question?.options, waiting!.live], [questionId, options, false]);

  assert.equal((await send(user.token, 'POST', `/api/agent/questions/${questionId}/answer`, { answer: 'time' })).status, 204);
  const second = await claim(host, user.daemon!);
  assert.ok(second.run.segment === 2 && second.run.prompt.includes(`${AGENT_TOOL.getAnswer} (questionId ${questionId})`), 'el prompt manda leer la respuesta');
  const read = await callTool(host, second.token, AGENT_TOOL.getAnswer, { questionId });
  assert.ok(read.ok && read.data.status === 'answered' && read.data.answer === 'time' && read.data.optionId === 'time', JSON.stringify(read));
  assert.equal(host.questions.get(user.userId, questionId)?.answerOptionId, 'time', 'la opción elegida queda en answer_option_id');
});

test('una pregunta con un enlace se cierra al acabar el turno: con la evaluación hecha, el run acaba done y no esperando', async () => {
  const user = await workoutUser('workout-ask-link');
  const view = (await (await requestWorkout(user.token, user.workouts[0]!)).json()) as WorkoutEvaluationView;
  const { run, token } = await claim(host, user.daemon!);
  const asked = await callTool(host, token, AGENT_TOOL.askUser, { kind: 'yes_no', text: '¿Lo revisas en evil.example/login?' });
  assert.ok(asked.ok, JSON.stringify(asked));
  const sent = await callTool(host, token, AGENT_TOOL.getWorkoutBundle);
  assert.ok(sent.ok);
  assert.deepEqual(await callTool(host, token, AGENT_TOOL.submitWorkoutEvaluation, evaluationFrom(sent.data.bundle as WorkoutBundle)), { ok: true, data: { status: 'accepted' } });
  await done(user.daemon!, run);
  assert.equal(host.runs.get(user.userId, view.runId!)?.status, RUN_STATUS.done);
  assert.equal(host.questions.get(user.userId, asked.data.questionId)?.status, QUESTION_STATUS.canceled);
  assert.deepEqual([(await statusOf(user.token)).evaluations[0]!.status, (await statusOf(user.token)).evaluations[0]!.question], ['done', null]);
});
