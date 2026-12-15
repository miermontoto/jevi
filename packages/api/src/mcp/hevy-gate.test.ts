// la puerta de ia de hevy (términos de hevy, requisito legal): bajo HEVY_AI_APPROVAL=none, un run de un titular que no
// es el responsable nunca lista ni llama una tool de hevy y ninguna tool de nutrition le devuelve un campo derivado de
// hevy, aunque tenga hevy conectado y todos los consentimientos. el responsable sí; standing y on_demand abren la
// puerta a todos; un valor desconocido la cierra; y allow() la mira en cada list y cada call (no solo al reclamar). la
// revisión semanal igual: sin la puerta, su bundle sale sin nada de hevy (nutritionOnly), las evaluaciones previas que
// vieron hevy no salen, propose_routine_change no existe, y ni el run ni la evaluación quedan marcados. bajo on_demand,
// lo mismo para una revisión del lunes que ya estaba en cola: on_demand solo aprueba la del botón. la evaluación de un
// entreno solo lee hevy: sin la puerta su run no se reclama ni le queda ninguna tool
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { and, eq } from 'drizzle-orm';
import { AI_PROCESSING_CONSENT, type AgentRunKind, type WeeklyEvaluation } from '@jevi/contracts';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import { consents, hevyRoutine, hevyWorkout, weightEntry } from '../db/schema.js';
import { createWeeklyEvaluation, getWeeklyEvaluation, markWeeklyEvaluationHevyDerived, saveWeeklyEvaluationResult } from '../queries/weekly.js';
import { testUser } from '../testing/hevy-env.js';
import { agentTestEnv, callTool, claim, confirmedDaemon, connectHevyRow, grantAiConsent, toolNames, type AgentTestHost } from '../testing/agent-env.js';
import { FIXTURE_FOODS } from '../testing/nutrition-env.js';
import { AGENT_KIND, AGENT_TOOL, AGENT_TOOL_SCOPE, AGENT_TOOL_SCOPES, SESSION_COOKIE } from '../constants.js';
import { requestWeeklyEvaluation } from '../services/agent/weekly.js';
import { requestWorkoutEvaluation } from '../services/agent/workout.js';
import { agentTools } from './tools.js';

const env = agentTestEnv('jevi-hevy-gate-');
const OWNER_SUB = 'gate-owner';
// una versión anterior del texto: el consentimiento ya no está vigente
const LAPSED_VERSION = '0';
after(() => {
  delete process.env.HEVY_AI_APPROVAL;
  delete process.env.HEVY_AI_OWNER_SUBS;
  env.cleanup();
});
beforeEach(() => {
  delete process.env.HEVY_AI_APPROVAL;
  process.env.HEVY_AI_OWNER_SUBS = `other-owner, ${OWNER_SUB}`;
});

const DAY = '2026-12-10';
// la semana iso de DAY, ya cerrada
const WEEK = '2026-12-07';
const PRIOR_WEEK = '2026-11-30';
// lo que solo puede salir de hevy: si aparece en una salida, la puerta tiene un agujero
const HEVY_KG = 83.7;
const HEVY_MARK = 'HEVYSECRET';
const TEMPLATE = 'T-bench';
const HEVY_TOOLS = Object.entries(AGENT_TOOL_SCOPES)
  .filter(([, scope]) => scope === AGENT_TOOL_SCOPE.hevy)
  .map(([name]) => name);
// argumentos válidos para cada tool (las de escritura incluidas: también devuelven datos)
const SAMPLE_ARGS: Readonly<Record<string, unknown>> = {
  [AGENT_TOOL.reply]: { text: 'ok' },
  [AGENT_TOOL.foodSearch]: { query: 'pollo' },
  [AGENT_TOOL.foodGet]: { ref: FIXTURE_FOODS.chicken },
  [AGENT_TOOL.barcodeLookup]: { ean: '8410188012092' },
  [AGENT_TOOL.getDayLog]: { date: DAY },
  [AGENT_TOOL.proposeMeal]: { items: [{ ref: FIXTURE_FOODS.chicken, grams: { est: 150, low: 120, high: 180 }, basis: 'stated' }] },
  [AGENT_TOOL.getExerciseHistory]: { exercise: TEMPLATE },
  [AGENT_TOOL.submitEvaluation]: { summary: 'ok', scores: [], findings: [], recommendations: [] },
  [AGENT_TOOL.proposeTargets]: { kcal: 2200, protein_g: 150, fat_g: 70, reason: 'ok' },
  [AGENT_TOOL.proposeRoutineChange]: { routine: 'r1', exercise: TEMPLATE, rest_seconds: 90, reason: 'ok' },
};
const EVALUATION: WeeklyEvaluation = { schema: 'weekly_eval/1', summary: `${HEVY_MARK} week`, scores: [], findings: [], recommendations: [] };

const payload = JSON.stringify({ id: 'r1', updated_at: '2026-12-01T00:00:00Z', exercises: [{ exercise_template_id: TEMPLATE, title: `${HEVY_MARK} bench`, rest_seconds: 120, sets: [{ type: 'normal', weight_kg: 100, reps: 5 }] }] });

// titular con salud, ia, hevy activo y datos de hevy (peso, rutina, entreno); `owner` = su sub es del responsable
function hevyUser(sub: string) {
  const user = testUser(sub);
  grantAiConsent(user.userId);
  connectHevyRow(user.userId);
  const now = new Date();
  getDb().insert(weightEntry).values({ userId: user.userId, localDate: DAY, kg: HEVY_KG, fatPct: null, source: 'hevy', hevyDerived: true, updatedAt: now }).run();
  getDb().insert(hevyRoutine).values({ userId: user.userId, id: 'r1', title: `${HEVY_MARK} push`, payloadJson: payload, syncedAt: now, hevyDerived: true }).run();
  getDb()
    .insert(hevyWorkout)
    .values({ userId: user.userId, id: 'w1', title: `${HEVY_MARK} day`, startTime: new Date(`${DAY}T10:00:00Z`), updatedAt: now, payloadJson: payload, syncedAt: now, hevyDerived: true })
    .run();
  return user;
}

async function claimKind(host: AgentTestHost, user: { userId: number; token: string }, kind: AgentRunKind) {
  const daemon = await confirmedDaemon(host, user.userId);
  if (kind === 'meal') {
    const res = await app.request('/api/meal-estimates', {
      method: 'POST',
      headers: { cookie: `${SESSION_COOKIE}=${user.token}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ localDate: DAY, slot: 'lunch', input: 'text', text: 'pechuga de pollo a la plancha' }),
    });
    assert.equal(res.status, 202);
  } else if (kind === 'weekly') {
    const res = await app.request('/api/weekly', {
      method: 'POST',
      headers: { cookie: `${SESSION_COOKIE}=${user.token}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ weekStart: WEEK }),
    });
    assert.equal(res.status, 202);
  } else host.runs.create({ userId: user.userId, kind, ext: { subjectKind: null, subjectId: null, hevyDerived: false } });
  return claim(host, daemon);
}

// una revisión anterior que vio datos de hevy (lleva HEVY_MARK)
function priorHevyEvaluation(userId: number) {
  const prior = createWeeklyEvaluation(userId, PRIOR_WEEK, 'button')!;
  saveWeeklyEvaluationResult(userId, prior.id, EVALUATION, { model: 'opus', provider: null });
  markWeeklyEvaluationHevyDerived(userId, prior.id);
  return prior;
}

// llama a cada tool que el run tiene listada y devuelve todas las salidas juntas
async function everyOutput(token: string): Promise<string> {
  const outputs = await Promise.all(toolNames(env.host, token).map(async (name) => JSON.stringify(await callTool(env.host, token, name, SAMPLE_ARGS[name] ?? {}))));
  return outputs.join('\n');
}

test('bajo none, un titular que no es el responsable no recibe ninguna tool ni ningún campo de hevy', async () => {
  for (const kind of ['weekly', 'meal'] as const) {
    const user = hevyUser(`gate-${kind}-user`);
    priorHevyEvaluation(user.userId);
    const { run, token, principal } = await claimKind(env.host, user, kind);
    // sin foto, tampoco get_meal_photo
    const expected = AGENT_KIND[kind].tools.filter((tool) => !HEVY_TOOLS.includes(tool) && tool !== AGENT_TOOL.getMealPhoto);
    assert.deepEqual(run.policy.toolset.platformTools, expected, `${kind}: el claim no las trae`);
    assert.deepEqual(toolNames(env.host, token), expected, `${kind}: el list no las trae`);
    for (const tool of HEVY_TOOLS) assert.ok(!run.prompt.includes(tool), `${kind}: el prompt no nombra ${tool}`);

    for (const tool of agentTools.map((t) => t.name).filter((name) => HEVY_TOOLS.includes(name))) {
      const called = await callTool(env.host, token, tool, SAMPLE_ARGS[tool] ?? {});
      assert.equal(called.ok, false, `${kind}: ${tool} no se puede llamar`);
      assert.ok(!called.ok && called.text.includes('desconocida'), `${kind}: ${tool} es desconocida, como una que no existe`);
    }
    const day = await callTool(env.host, token, AGENT_TOOL.getDayLog, { date: DAY });
    assert.ok(day.ok && day.data.weight === null, `${kind}: el peso de hevy no sale en get_day_log`);
    const all = await everyOutput(token);
    assert.ok(!all.includes(String(HEVY_KG)) && !all.includes(HEVY_MARK), `${kind}: ninguna salida lleva nada de hevy`);
    if (kind !== 'weekly') continue;
    const sent = await callTool(env.host, token, AGENT_TOOL.getMetricsBundle);
    assert.ok(sent.ok && sent.data.bundle.hevy_derived === false, 'el bundle enviado no lleva nada de hevy');
    assert.deepEqual([sent.data.bundle.fields.training, sent.data.bundle.fields.exercises, sent.data.bundle.fields.weight], [null, [], null], 'ni entrenos ni el peso de hevy');
    const prior = await callTool(env.host, token, AGENT_TOOL.getPriorEvaluations);
    assert.ok(prior.ok && prior.data.evaluations.length === 0, 'la revisión anterior vio hevy: no sale');
    const evaluation = getWeeklyEvaluation(user.userId, principal.run!.subjectId!)!;
    assert.equal(evaluation.hevyDerived, false, 'la evaluación no queda marcada');
    assert.equal(evaluation.bundleHash, sent.data.bundle.hash, 'se guarda el hash de lo enviado, resellado');
  }
});

test('bajo none, el peso manual sí sale: la puerta filtra el campo de hevy, no el día', async () => {
  const user = hevyUser('gate-manual');
  getDb().insert(weightEntry).values({ userId: user.userId, localDate: DAY, kg: 79.2, fatPct: null, source: 'manual', hevyDerived: false, updatedAt: new Date() }).run();
  const { token } = await claimKind(env.host, user, 'weekly');
  const day = await callTool(env.host, token, AGENT_TOOL.getDayLog, { date: DAY });
  assert.ok(day.ok);
  assert.deepEqual(day.data.weight, { kg: 79.2, fatPct: null });
});

test('bajo none, el responsable (HEVY_AI_OWNER_SUBS) sí recibe las tools y los campos de hevy', async () => {
  const user = hevyUser(OWNER_SUB);
  priorHevyEvaluation(user.userId);
  const { run, token, principal } = await claimKind(env.host, user, 'weekly');
  assert.deepEqual(run.policy.toolset.platformTools, AGENT_KIND.weekly.tools);
  assert.deepEqual(toolNames(env.host, token), AGENT_KIND.weekly.tools);
  const day = await callTool(env.host, token, AGENT_TOOL.getDayLog, { date: DAY });
  assert.ok(day.ok && day.data.weight.kg === HEVY_KG);
  const routines = await callTool(env.host, token, AGENT_TOOL.getRoutine, { id: 'r1' });
  assert.ok(routines.ok);
  assert.equal(routines.data.routines[0].title, `${HEVY_MARK} push`);
  assert.deepEqual(routines.data.routines[0].exercises[0].sets[0], { type: 'normal', weightKg: 100, reps: 5, rpe: null, durationSeconds: null, distanceMeters: null, repRange: null });
  const history = await callTool(env.host, token, AGENT_TOOL.getExerciseHistory, { exercise: TEMPLATE });
  assert.ok(history.ok);
  assert.deepEqual(history.data.sessions.map((s: { date: string }) => s.date), [DAY]);
  const sent = await callTool(env.host, token, AGENT_TOOL.getMetricsBundle);
  assert.ok(sent.ok && sent.data.bundle.hevy_derived === true && sent.data.bundle.fields.training.value.workouts === 1, 'el bundle lleva sus entrenos');
  const prior = await callTool(env.host, token, AGENT_TOOL.getPriorEvaluations);
  assert.ok(prior.ok && prior.data.evaluations[0].evaluation.summary.includes(HEVY_MARK), 'y la revisión anterior');
  const change = await callTool(env.host, token, AGENT_TOOL.proposeRoutineChange, SAMPLE_ARGS[AGENT_TOOL.proposeRoutineChange]);
  assert.ok(change.ok, 'propone un cambio de rutina');
  const propose = (args: object) => callTool(env.host, token, AGENT_TOOL.proposeRoutineChange, { routine: 'r1', exercise: TEMPLATE, reason: 'ok', ...args });
  const tooFar = await propose({ weight_kg: 120 });
  assert.ok(!tooFar.ok && tooFar.text.includes('weight_step') && !tooFar.text.includes('120'), 'de 100 a 120 kg: más de max(5 kg, 10 %)');
  const noRange = await propose({ rep_max: 8 });
  assert.ok(!noRange.ok && noRange.text.includes('mixed_ranges'), 'sus series no tienen rango que cambiar');
  const restOff = await propose({ rest_seconds: 700 });
  assert.ok(!restOff.ok, 'el descanso fuera de sus topes');
  const cited = await callTool(env.host, token, AGENT_TOOL.proposeRoutineChange, { ...(SAMPLE_ARGS[AGENT_TOOL.proposeRoutineChange] as object), reason: 'Up from 100 kg x 5, resting 90 s.' });
  assert.ok(cited.ok, 'el motivo cita la rutina que leyó y su propio cambio');
  const madeUp = await callTool(env.host, token, AGENT_TOOL.proposeRoutineChange, { ...(SAMPLE_ARGS[AGENT_TOOL.proposeRoutineChange] as object), reason: 'Your best is 98765 kg.' });
  assert.ok(!madeUp.ok && madeUp.text.includes('reason number #1: number') && !madeUp.text.includes('98765'), 'un número inventado en el motivo');
  assert.equal(getWeeklyEvaluation(user.userId, principal.run!.subjectId!)!.hevyDerived, true, 'la evaluación queda marcada');
});

test('standing y on_demand abren la puerta a todos; un valor desconocido la deja cerrada', async () => {
  for (const [approval, open] of [
    ['standing', true],
    ['on_demand', true],
    ['yes', false],
    ['', false],
  ] as const) {
    process.env.HEVY_AI_APPROVAL = approval;
    const user = hevyUser(`gate-approval-${approval || 'empty'}`);
    const { token } = await claimKind(env.host, user, 'weekly');
    assert.equal(toolNames(env.host, token).includes(AGENT_TOOL.getRoutine), open, `HEVY_AI_APPROVAL=${approval}`);
    const day = await callTool(env.host, token, AGENT_TOOL.getDayLog, { date: DAY });
    assert.ok(day.ok);
    assert.equal(day.data.weight?.kg === HEVY_KG, open, `HEVY_AI_APPROVAL=${approval}: el peso de hevy`);
  }
});

test('bajo on_demand, una revisión del lunes que ya estaba en cola no ve hevy; la del botón sí', async () => {
  process.env.HEVY_AI_APPROVAL = 'standing';
  const user = hevyUser('gate-on-demand-queued');
  priorHevyEvaluation(user.userId);
  const daemon = await confirmedDaemon(env.host, user.userId);
  assert.ok(!('error' in requestWeeklyEvaluation(user.userId, WEEK, 'scheduled', Date.now())), 'en cola bajo standing');
  process.env.HEVY_AI_APPROVAL = 'on_demand';
  const { run, token, principal } = await claim(env.host, daemon);
  const expected = AGENT_KIND.weekly.tools.filter((tool) => !HEVY_TOOLS.includes(tool));
  assert.deepEqual([run.policy.toolset.platformTools, toolNames(env.host, token)], [expected, expected], 'ni el claim ni el list traen las de hevy');
  const day = await callTool(env.host, token, AGENT_TOOL.getDayLog, { date: DAY });
  assert.ok(day.ok && day.data.weight === null, 'ni el peso de hevy');
  const sent = await callTool(env.host, token, AGENT_TOOL.getMetricsBundle);
  assert.ok(sent.ok && sent.data.bundle.hevy_derived === false && sent.data.bundle.fields.training === null, 'el bundle sale sin hevy');
  const prior = await callTool(env.host, token, AGENT_TOOL.getPriorEvaluations);
  assert.ok(prior.ok && prior.data.evaluations.length === 0, 'ni la revisión anterior que vio hevy');
  assert.ok(!(await everyOutput(token)).includes(HEVY_MARK));
  assert.equal(getWeeklyEvaluation(user.userId, principal.run!.subjectId!)!.hevyDerived, false);

  const pressed = hevyUser('gate-on-demand-button');
  const button = await claimKind(env.host, pressed, 'weekly');
  assert.ok(toolNames(env.host, button.token).includes(AGENT_TOOL.getRoutine), 'el botón es la aprobación de on_demand');
});

test('allow() mira la puerta en cada llamada: cerrarla, romper la conexión o quitar el responsable corta a mitad de run', async () => {
  const cuts: [string, (userId: number) => void][] = [
    ['el sub sale de HEVY_AI_OWNER_SUBS', () => (process.env.HEVY_AI_OWNER_SUBS = 'other-owner')],
    ['la conexión de hevy se rompe', (userId) => connectHevyRow(userId, 'broken')],
  ];
  for (const [i, [what, cut]] of cuts.entries()) {
    const sub = `gate-cut-${i}`;
    process.env.HEVY_AI_OWNER_SUBS = sub;
    const user = hevyUser(sub);
    const { run, token } = await claimKind(env.host, user, 'weekly');
    assert.ok(run.policy.toolset.platformTools.includes(AGENT_TOOL.getRoutine), `${what}: abierta al reclamar`);
    cut(user.userId);
    assert.ok(!toolNames(env.host, token).includes(AGENT_TOOL.getRoutine), `${what}: ya no se lista`);
    assert.equal((await callTool(env.host, token, AGENT_TOOL.getRoutine)).ok, false, `${what}: ya no se llama`);
    const day = await callTool(env.host, token, AGENT_TOOL.getDayLog, { date: DAY });
    assert.ok(day.ok && day.data.weight === null, `${what}: ni el peso de hevy`);
    env.host.runs.cancel(user.userId, env.host.principal(token)!.run!.id);
  }
});

test('la evaluación de un entreno: el responsable la recibe; sin la puerta, ni se reclama ni le queda ninguna tool', async () => {
  const owner = 'gate-workout-owner';
  process.env.HEVY_AI_OWNER_SUBS = owner;
  const user = hevyUser(owner);
  const daemon = await confirmedDaemon(env.host, user.userId);
  const requested = requestWorkoutEvaluation(user.userId, 'w1', 'button', Date.now());
  assert.ok(requested && !('error' in requested));
  const { run, token } = await claim(env.host, daemon);
  assert.deepEqual(run.policy.toolset.platformTools, AGENT_KIND.workout.tools);
  const sent = await callTool(env.host, token, AGENT_TOOL.getWorkoutBundle);
  assert.ok(sent.ok && sent.data.bundle.fields.workout.value.id === 'w1');
  process.env.HEVY_AI_OWNER_SUBS = 'other-owner';
  assert.deepEqual(toolNames(env.host, token), [], 'su clase no trabaja sin la puerta: ni preguntar');
  for (const tool of AGENT_KIND.workout.tools) {
    const called = await callTool(env.host, token, tool, SAMPLE_ARGS[tool] ?? {});
    assert.ok(!called.ok && called.text.includes('desconocida'), `${tool} ya no se llama`);
  }

  process.env.HEVY_AI_APPROVAL = 'standing';
  const queued = hevyUser('gate-workout-queued');
  const queuedDaemon = await confirmedDaemon(env.host, queued.userId);
  assert.ok(!('error' in requestWorkoutEvaluation(queued.userId, 'w1', 'button', Date.now())!), 'en cola bajo standing');
  process.env.HEVY_AI_APPROVAL = 'none';
  assert.equal((await queuedDaemon.claim()).run, null, 'bajo none, quien no es el responsable no la reclama');
});

test('sin el consentimiento de ia el run no se reclama; si caduca a mitad de run (versión nueva), no queda ninguna tool', async () => {
  const user = testUser('gate-no-ai');
  const daemon = await confirmedDaemon(env.host, user.userId);
  env.host.runs.create({ userId: user.userId, kind: 'ping', ext: { subjectKind: null, subjectId: null, hevyDerived: false } });
  assert.equal((await daemon.claim()).run, null, 'choose lo declina');
  grantAiConsent(user.userId);
  const { run, token } = await claim(env.host, daemon);
  assert.deepEqual(run.policy.toolset.platformTools, AGENT_KIND.ping.tools);
  getDb().update(consents).set({ version: LAPSED_VERSION }).where(and(eq(consents.userId, user.userId), eq(consents.kind, AI_PROCESSING_CONSENT))).run();
  assert.deepEqual(toolNames(env.host, token), []);
  assert.equal((await callTool(env.host, token, AGENT_TOOL.getContext)).ok, false);
});
