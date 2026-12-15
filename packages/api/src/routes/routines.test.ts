// propuestas de cambio de rutina (j6a) contra la api entera y el hevy falso (nunca el de verdad): la doble progresión tras
// la sync, idempotente; aplicar con GET, PUT del cuerpo entero (sin los campos de solo lectura, con lo desconocido tal
// cual) y re-GET; superseded si la rutina se movió; los fallos del PUT y de su verificación; descartar; consentimiento,
// conexión y puerta de ia de hevy; la propuesta semanal confirmada por el mismo camino; los presupuestos de PUT
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { and, eq } from 'drizzle-orm';
import {
  AI_PROCESSING_CONSENT,
  CONSENT_VERSION,
  DEFAULT_TIMEZONE,
  type RoutineProposalsResponse,
  type RoutineProposalView,
  type WeeklyStatusResponse,
} from '@jevi/contracts';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import { hevyConnection, routineProposal, users } from '../db/schema.js';
import { grantConsent } from '../queries/consents.js';
import { getHevyRoutine } from '../queries/hevy.js';
import { getRoutineProposalOfWeekly } from '../queries/routines.js';
import { createWeeklyEvaluation, getWeeklyProposal, listWeeklyProposals, saveWeeklyEvaluationResult, upsertWeeklyProposal } from '../queries/weekly.js';
import { lastClosedWeek } from '../services/agent/weekly.js';
import { hevyRoutinePutBudget } from '../services/hevy/client.js';
import { linkHevyAccount } from '../services/hevy/connect.js';
import { hevySyncIdle, syncHevy } from '../services/hevy/sync.js';
import { makeRoutine, makeWorkout } from '../testing/fake-hevy.js';
import { hevyTestEnv, testUser } from '../testing/hevy-env.js';
import { HEVY_PUT_KEEPS_ROUTINE_NOTES, HEVY_ROUTINE_PUT_BUDGET, HEVY_ROUTINE_URL, HEVY_ROUTINE_WRITE, SESSION_COOKIE } from '../constants.js';

const { fake, cleanup } = hevyTestEnv('jevi-routines-');
after(cleanup);
// la escritura encendida salvo en su propio test
process.env.HEVY_ROUTINE_WRITE = HEVY_ROUTINE_WRITE.on;
afterEach(() => {
  process.env.HEVY_ROUTINE_WRITE = HEVY_ROUTINE_WRITE.on;
  delete process.env.HEVY_AI_APPROVAL;
  fake.state.routinePutIgnored = false;
  fake.state.routinePutFailure = null;
  fake.state.routinePutTransform = null;
});

const DAY = 86_400_000;
const now = Date.now();
const BENCH = 'BENCH';
const SQUAT = 'SQUAT';
const NEXT_KG = 102.5;
const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const proposalsOf = async (token: string) => ((await (await app.request('/api/routines/proposals', { headers: cookie(token) })).json()) as RoutineProposalsResponse).proposals;
const decide = (token: string, proposal: { id: number; updatedAt: number }, action = 'apply', updatedAt = proposal.updatedAt) =>
  app.request(`/api/routines/proposals/${proposal.id}/${action}`, { method: 'POST', headers: { ...cookie(token), ...WRITE }, body: JSON.stringify({ updatedAt }) });
const decided = async (token: string, proposal: RoutineProposalView, action = 'apply') => {
  const res = await decide(token, proposal, action);
  assert.equal(res.status, 200);
  return (await res.json()) as RoutineProposalView;
};
const puts = () => fake.count('PUT ');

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

test('tras la sync, la doble progresión propone +2,5 kg con su evidencia; otra sync no la duplica ni la mueve', async () => {
  const user = await progressing('gen');
  const { proposal } = user;
  assert.deepEqual([proposal.source, proposal.status, proposal.failure, proposal.routineId, proposal.exerciseId], ['code', 'proposed', null, user.routineId, BENCH]);
  assert.deepEqual(proposal.change, { weightKg: NEXT_KG, repMin: null, repMax: null, restSeconds: null });
  assert.deepEqual(proposal.before, { weightKg: 100, repMin: 3, repMax: 5, restSeconds: 120 });
  assert.equal(proposal.url, `${HEVY_ROUTINE_URL}${user.routineId}`);
  assert.ok(proposal.evidence.kind === 'progression' && proposal.evidence.action === 'add_load');
  assert.deepEqual(
    proposal.evidence.sessions.map((session) => session.sets),
    [
      [{ weightKg: 100, reps: 5, rpe: 8 }],
      [{ weightKg: 100, reps: 5, rpe: 8 }],
    ],
  );
  await syncHevy(user.userId);
  assert.deepEqual(await proposalsOf(user.token), [proposal]);

  const noConsent = testUser('gen-no-consent', { consent: false });
  assert.equal((await app.request('/api/routines/proposals', { headers: cookie(noConsent.token) })).status, 403);
  assert.equal((await decide(noConsent.token, proposal)).status, 403);
  assert.equal((await decide(testUser('gen-other').token, proposal)).status, 404, 'la de otro titular no existe');
});

test('aplicar: GET, PUT del cuerpo entero sin los campos de solo lectura y con lo desconocido tal cual, re-GET y guardado', async () => {
  const user = await progressing('apply');
  const before = structuredClone(fake.routine(user.hevyUser, user.routineId)!) as Record<string, unknown> & { exercises: (Record<string, unknown> & { sets: Record<string, unknown>[] })[] };
  const sent = fake.state.routinePuts.length;
  assert.equal((await decide(user.token, user.proposal, 'apply', user.proposal.updatedAt - 1)).status, 409, 'otra versión que la vista');
  assert.equal(puts(), 0);

  const applied = await decided(user.token, user.proposal);
  assert.deepEqual([applied.status, applied.failure, typeof applied.appliedAt], ['applied', null, 'number']);
  const { id: _id, created_at: _created, updated_at: _updated, exercises, ...routine } = before;
  assert.deepEqual(fake.state.routinePuts.slice(sent), [
    {
      routine: {
        ...routine,
        exercises: exercises.map(({ index: _index, title: _title, sets, ...exercise }) => ({
          ...exercise,
          sets: sets.map(({ index: _i, ...set }) => (exercise.exercise_template_id === BENCH && set.type === 'normal' ? { ...set, weight_kg: NEXT_KG } : set)),
        })),
      },
    },
  ]);
  assert.ok('notes' in routine && 'future_field' in routine && 'folder_id' in routine, 'lo que el GET no documenta o jevi no conoce viaja tal cual');

  const current = fake.routine(user.hevyUser, user.routineId)!;
  assert.ok(Date.parse(current.updated_at!) > Date.parse(before.updated_at as string));
  const bench = current.exercises!.find((e) => e.exercise_template_id === BENCH)!;
  assert.deepEqual(bench.sets!.map((set) => set.weight_kg), [50, NEXT_KG, NEXT_KG, NEXT_KG], 'el calentamiento no cambia');
  assert.deepEqual(current.exercises!.find((e) => e.exercise_template_id === SQUAT), before.exercises[1]);
  const row = getDb().select().from(routineProposal).where(eq(routineProposal.id, applied.id)).get()!;
  assert.deepEqual(JSON.parse(row.hevyResponseJson!), current, 'la rutina del re-GET se guarda con la propuesta');
  assert.equal(getHevyRoutine(user.userId, user.routineId)?.updatedAt?.getTime(), Date.parse(current.updated_at!), 'y en la copia de la sync');

  assert.equal((await decide(user.token, applied)).status, 409, 'una vez');
  assert.equal((await decide(user.token, applied, 'dismiss')).status, 409);
  await syncHevy(user.userId);
  assert.deepEqual((await proposalsOf(user.token)).map((p) => [p.id, p.status]), [[applied.id, 'applied']], 'la rutina ya pide 102,5 kg: nada nuevo');
  assert.equal(fake.count('POST /api.hevyapp.com/v1/routines'), 0, 'jevi nunca crea rutinas');
});

test('una rutina cuyo GET no trae sus notas (como documenta la spec) no se escribe: el PUT podría borrarlas', async () => {
  assert.equal(HEVY_PUT_KEEPS_ROUTINE_NOTES, false, 'hasta la prueba en vivo');
  const user = await progressing('no-notes', { notes: null });
  assert.equal('notes' in fake.routine(user.hevyUser, user.routineId)!, false);
  const sent = puts();
  const failed = await decided(user.token, user.proposal);
  assert.deepEqual([failed.status, failed.failure], ['failed', 'shape']);
  assert.equal(puts(), sent, 'ningún PUT');
});

test('lo que tocaría más de lo que dice el cambio ni se propone ni se escribe (series en rampa)', async () => {
  const ramp = (routine: ReturnType<typeof makeRoutine>) =>
    routine.exercises!.find((e) => e.exercise_template_id === BENCH)!.sets!.forEach((s, i) => {
      if (s.type === 'normal') s.weight_kg = 70 + i * 10;
    });
  fake.addUser('h-ramp');
  const routine = makeRoutine('rt-ramp', [{ template: BENCH, weightKg: 100, repMin: 3, repMax: 5 }], { notes: 'n' });
  ramp(routine);
  fake.setRoutines('h-ramp', [routine]);
  fake.putWorkout('h-ramp', makeWorkout('ramp-1', now - 4 * DAY));
  fake.putWorkout('h-ramp', makeWorkout('ramp-2', now - DAY));
  const { userId, token } = testUser('ramp');
  assert.equal(await linkHevyAccount(userId, fake.code('h-ramp'), false), 'connected');
  await hevySyncIdle();
  assert.deepEqual(await proposalsOf(token), [], '80/90/100 no pasan todas a 102,5');

  // hevy la tiene en rampa aunque la copia era plana (mismo updated_at): falla unsupported sin PUT
  const late = await progressing('ramp-late');
  ramp(fake.routine(late.hevyUser, late.routineId)!);
  const sent = puts();
  const failed = await decided(late.token, late.proposal);
  assert.deepEqual([failed.status, failed.failure], ['failed', 'unsupported']);
  assert.equal(puts(), sent);
});

test('si la rutina cambió en hevy desde la propuesta, o ya no está, queda superseded sin PUT', async () => {
  const moved = await progressing('moved');
  const sent = puts();
  fake.setRoutines(moved.hevyUser, [{ ...fake.routine(moved.hevyUser, moved.routineId)!, title: 'editada en hevy', updated_at: new Date(now).toISOString() }]);
  assert.equal((await decided(moved.token, moved.proposal)).status, 'superseded');
  assert.equal(puts(), sent);
  assert.equal(getHevyRoutine(moved.userId, moved.routineId)?.title, 'editada en hevy', 'la copia de la rutina se refresca');
  assert.deepEqual((await proposalsOf(moved.token)).map((p) => p.status), ['superseded'], 'la misma evidencia no se vuelve a proponer');

  const gone = await progressing('gone');
  fake.setRoutines(gone.hevyUser, []);
  assert.equal((await decided(gone.token, gone.proposal)).status, 'superseded');
  assert.equal(puts(), sent);
});

test('el re-GET decide: un PUT ignorado falla, un 503 que llegó queda aplicado, uno que no sigue propuesto y un 400 falla', async () => {
  const ignored = await progressing('ignored');
  fake.state.routinePutIgnored = true;
  const notLanded = await decided(ignored.token, ignored.proposal);
  assert.deepEqual([notLanded.status, notLanded.failure], ['failed', 'not_landed']);
  fake.state.routinePutIgnored = false;

  const landed = await progressing('landed');
  fake.state.routinePutFailure = { status: 503, applied: true };
  assert.equal((await decided(landed.token, landed.proposal)).status, 'applied');

  const lost = await progressing('lost');
  fake.state.routinePutFailure = { status: 503, applied: false };
  const res = await decide(lost.token, lost.proposal);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: 'hevy_unavailable' });
  assert.deepEqual(await proposalsOf(lost.token), [lost.proposal], 'nada cambió: se puede reintentar');
  assert.equal((await decided(lost.token, lost.proposal)).status, 'applied');

  const rejected = await progressing('rejected');
  fake.state.routinePutFailure = { status: 400, applied: false };
  const failed = await decided(rejected.token, rejected.proposal);
  assert.deepEqual([failed.status, failed.failure], ['failed', 'rejected']);
});

test('la verificación compara el re-GET entero con lo enviado: otra cosa guardada (un campo, una serie) queda en drift', async () => {
  const lostField = await progressing('drift-field');
  fake.state.routinePutTransform = (routine) => {
    delete (routine as Record<string, unknown>).future_field;
  };
  const field = await decided(lostField.token, lostField.proposal);
  assert.deepEqual([field.status, field.failure], ['failed', 'drift'], 'hevy perdió un campo de la rutina');

  const lostSet = await progressing('drift-set');
  fake.state.routinePutTransform = (routine) => {
    routine.exercises![0]!.sets!.pop();
  };
  const set = await decided(lostSet.token, lostSet.proposal);
  assert.deepEqual([set.status, set.failure], ['failed', 'drift'], 'una serie menos');

  const rounded = await progressing('drift-rounded');
  fake.state.routinePutTransform = (routine) => {
    routine.exercises![0]!.sets![1]!.weight_kg! += 0.001;
  };
  assert.equal((await decided(rounded.token, rounded.proposal)).status, 'applied', 'un redondeo de hevy no cuenta');
});

test('si regenerar las propuestas falla tras un PUT bueno, el titular ve lo aplicado y no un 503', async () => {
  const user = await progressing('refresh-fails');
  // una zona horaria que Intl no conoce: regenerar (localDate) lanza; escribir no la usa
  getDb().update(users).set({ timezone: 'Not/AZone' }).where(eq(users.id, user.userId)).run();
  const res = await decide(user.token, user.proposal);
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as RoutineProposalView).status, 'applied');
  assert.equal(getDb().select().from(routineProposal).where(eq(routineProposal.id, user.proposal.id)).get()?.status, 'applied');
});

test('descartar: en la versión vista, una vez, y la misma evidencia no se vuelve a proponer', async () => {
  const user = await progressing('dismiss');
  assert.equal((await decide(user.token, user.proposal, 'dismiss', user.proposal.updatedAt + 1)).status, 409);
  const dismissed = await decided(user.token, user.proposal, 'dismiss');
  assert.equal(dismissed.status, 'dismissed');
  assert.equal((await decide(user.token, dismissed)).status, 409);
  await syncHevy(user.userId);
  assert.deepEqual((await proposalsOf(user.token)).map((p) => p.status), ['dismissed']);
  assert.equal(fake.calls.some((call) => call.startsWith('PUT') && call.includes('rt-dismiss')), false, 'descartar no toca hevy');
});

test('sin conexión activa no se aplica (409) y hevy no oye nada', async () => {
  const user = await progressing('broken');
  getDb().update(hevyConnection).set({ status: 'broken' }).where(eq(hevyConnection.userId, user.userId)).run();
  const calls = fake.calls.length;
  const res = await decide(user.token, user.proposal);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: 'hevy_disconnected' });
  assert.equal(fake.calls.length, calls);
});

// una revisión hecha de la última semana cerrada con un cambio de rutina del agente sobre la sentadilla (5-7, 180 s)
function weeklyRoutineChange(user: Awaited<ReturnType<typeof progressing>>) {
  grantConsent(user.userId, { kind: AI_PROCESSING_CONSENT, version: CONSENT_VERSION, textSha256: 'b'.repeat(64) });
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

  assert.equal((await app.request('/api/consents/withdraw', { method: 'POST', headers: { ...cookie(user.token), ...WRITE }, body: JSON.stringify({ kind: 'ai_processing' }) })).status, 204);
  assert.equal(getRoutineProposalOfWeekly(user.userId, weekly.id), null, 'retirar la ia borra su escritura');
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
  grantConsent(user.userId, { kind: AI_PROCESSING_CONSENT, version: CONSENT_VERSION, textSha256: 'b'.repeat(64) });
  process.env.HEVY_AI_APPROVAL = 'standing';
  assert.equal(((await (await decide(user.token, seen)).json()) as RoutineProposalView).status, 'applied');
  assert.equal(getDb().select().from(routineProposal).where(and(eq(routineProposal.userId, user.userId), eq(routineProposal.source, 'agent'))).get()?.status, 'applied');
});

// al final: agota los presupuestos de PUT de este proceso
test('presupuestos de PUT: por titular corta antes de llamar a hevy; el global, antes del PUT', async () => {
  const user = await progressing('budget');
  const attempts = HEVY_ROUTINE_PUT_BUDGET.perUser.max;
  for (let i = 0; i < attempts; i += 1) {
    fake.failNext(503);
    assert.equal((await decide(user.token, user.proposal)).status, 503, `intento ${i + 1}: hevy no responde`);
  }
  const calls = fake.calls.length;
  const limited = await decide(user.token, user.proposal);
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: 'rate_limited' });
  assert.equal(fake.calls.length, calls, 'sin hueco, ni el GET');

  const other = await progressing('budget-global');
  await Promise.allSettled(Array.from({ length: HEVY_ROUTINE_PUT_BUDGET.global.requests }, () => hevyRoutinePutBudget.take(0)));
  const sent = puts();
  assert.equal((await decide(other.token, other.proposal)).status, 429);
  assert.equal(puts(), sent, 'el PUT no sale');
  assert.deepEqual(await proposalsOf(other.token), [other.proposal]);
});
