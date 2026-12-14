// /api/metrics contra la api entera: el historial sintético guardado como lo dejaría hevy (payloads, plantillas,
// rutinas con rep_range, pesos de hevy y manuales, comidas y completitud) vuelve por la ruta con el mismo bundle y el
// mismo hash que el motor sobre ese historial; consentimiento en cada ruta, payloads raros, sin hevy, validación,
// aislamiento entre titulares, y el objetivo guardado con los objetivos propios y sus reglas
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';
import {
  addDays,
  CONSENT_ERROR,
  CONSENT_VERSION,
  DEFAULT_TIMEZONE,
  EMPTY_BODY_PROFILE,
  localDate,
  MANUAL_SOURCE,
  MANUAL_WEIGHT_SOURCE,
  weekStartOf,
  type BodyProfile,
  type DayBundle,
  type Goal,
  type GoalResponse,
  type TargetsErrorResponse,
  type WeekBundle,
  type WorkoutBundle,
} from '@jevi/contracts';
import { buildDayBundle, buildWeekBundle, buildWorkoutBundle, nutritionOnly, syntheticHistory, type History } from '@jevi/metrics';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import { auditLog, hevyRoutine, hevyTemplate, hevyWorkout, weightEntry } from '../db/schema.js';
import { createMeal, setDayCompleteness } from '../queries/meals.js';
import { loadHistory, METRICS_HISTORY_DAYS } from '../services/metrics.js';
import { testUser } from '../testing/hevy-env.js';
import { nutritionTestEnv } from '../testing/nutrition-env.js';
import { SESSION_COOKIE } from '../constants.js';
import metrics from './metrics.js';

const { cleanup } = nutritionTestEnv('jevi-metrics-routes-');
after(cleanup);

const BASE = '/api/metrics';
const MIDDLEWARE = 'ALL';
const WEEKS = 10;
const PROFILE: BodyProfile = { sex: 'female', birthYear: 1990, heightCm: 168 };
const GOAL: Goal = { kind: 'cut', ratePctPerWeek: 0.75 };
const GOAL_QUERY = `goal=${GOAL.kind}&rate=${GOAL.ratePctPerWeek}`;
const MINUTE_MS = 60_000;

const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const get = (token: string, path: string) => app.request(path, { headers: cookie(token) });
const getJson = async <T>(token: string, path: string): Promise<T> => {
  const res = await get(token, path);
  assert.equal(res.status, 200, path);
  return (await res.json()) as T;
};
const send = (method: string) => (token: string, path: string, body: unknown) => app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: JSON.stringify(body) });
const put = send('PUT');
const post = send('POST');
const del = (token: string, path: string) => app.request(path, { method: 'DELETE', headers: { ...cookie(token), ...WRITE } });

// el titular tiene historial hasta la semana pasada (cerrada: su bundle no depende de hoy)
const today = () => localDate(Date.now(), DEFAULT_TIMEZONE);
const START = addDays(weekStartOf(today()), -WEEKS * 7);
const LAST_WEEK = addDays(START, (WEEKS - 1) * 7);
const history = syntheticHistory({ seed: 21, start: START, weeks: WEEKS, profile: PROFILE });

// el historial como lo guardarían la sync de hevy y el registro de comida y peso
function store(userId: number, h: History) {
  const now = new Date();
  const db = getDb();
  h.templates.forEach((t) =>
    db
      .insert(hevyTemplate)
      .values({ userId, id: t.id, title: t.title, type: t.type, primaryMuscleGroup: t.primary, secondaryMuscleGroups: t.secondary, syncedAt: now, hevyDerived: t.hevy_derived })
      .run(),
  );
  const exercises = h.repRanges.map((r) => ({ exercise_template_id: r.templateId, sets: [{ type: 'normal', rep_range: { start: r.min, end: r.max } }, { type: 'normal', rep_range: { start: null, end: null } }] }));
  db.insert(hevyRoutine)
    .values({ userId, id: 'syn-routine', title: 'Rutina', updatedAt: now, payloadJson: JSON.stringify({ id: 'syn-routine', exercises }), syncedAt: now })
    .run();
  h.workouts.forEach((w) => {
    const payload = {
      id: w.id,
      title: w.title,
      exercises: w.exercises.map((e) => ({
        exercise_template_id: e.templateId,
        title: e.title,
        sets: e.sets.map((s) => ({ type: s.type, weight_kg: s.weightKg, reps: s.reps, rpe: s.rpe, distance_meters: s.distanceM, duration_seconds: s.durationS })),
      })),
    };
    db.insert(hevyWorkout)
      .values({
        userId,
        id: w.id,
        title: w.title,
        startTime: new Date(w.startMs),
        endTime: new Date(w.startMs + w.durationMin * MINUTE_MS),
        updatedAt: now,
        payloadJson: JSON.stringify(payload),
        syncedAt: now,
        hevyDerived: w.hevy_derived,
      })
      .run();
  });
  h.weights.forEach((w) =>
    db
      .insert(weightEntry)
      .values({ userId, localDate: w.date, kg: w.kg, fatPct: null, source: w.hevy_derived ? 'hevy' : MANUAL_WEIGHT_SOURCE, hevyDerived: w.hevy_derived, updatedAt: now })
      .run(),
  );
  // los completos se declaran; los parciales, la mitad sí y la otra mitad salen de tener algo registrado
  h.days.forEach((d, i) => {
    createMeal(userId, { localDate: d.date, slot: 'lunch', eatenAt: null }, [
      {
        foodRef: null,
        source: MANUAL_SOURCE,
        name: 'Comida',
        brand: null,
        grams: null,
        basis: 'manual',
        nutrients: { kcal: d.kcal, protein: d.protein, carbs: d.carbs, fat: d.fat, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null },
      },
    ]);
    if (d.status === 'complete' || i % 2 === 0) setDayCompleteness(userId, d.date, d.status);
  });
}

const owner = testUser('metrics-sub');
store(owner.userId, history);

test('cada ruta de /api/metrics pide el consentimiento de salud', async () => {
  const { token } = testUser('metrics-no-consent', { consent: false });
  const routes = metrics.routes.filter((route) => route.method !== MIDDLEWARE);
  assert.ok(routes.length >= 5);
  for (const { method, path } of routes) {
    const res = await app.request(`${BASE}${path}`, { method, headers: { ...cookie(token), ...WRITE }, body: method === 'GET' ? undefined : JSON.stringify(PROFILE) });
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.deepEqual(await res.json(), { error: CONSENT_ERROR });
  }
});

test('el perfil se guarda y se lee, y entra en el prior del tdee', async () => {
  assert.deepEqual(await getJson(owner.token, `${BASE}/profile`), { sex: null, birthYear: null, heightCm: null });
  assert.equal((await put(owner.token, `${BASE}/profile`, PROFILE)).status, 204);
  assert.deepEqual(await getJson(owner.token, `${BASE}/profile`), PROFILE);
});

test('el bundle de la ruta es el del motor sobre el mismo historial: mismo hash, semana a semana', async () => {
  for (let i = 0; i < WEEKS; i++) {
    const start = addDays(START, i * 7);
    const bundle = await getJson<WeekBundle>(owner.token, `${BASE}/week?start=${addDays(start, 3)}&${GOAL_QUERY}`);
    assert.deepEqual(bundle, buildWeekBundle(history, { asOf: today(), goal: GOAL }, start), `semana ${start}`);
  }
  const days = Array.from({ length: 7 }, (_, i) => addDays(LAST_WEEK, i));
  for (const date of days) {
    assert.deepEqual(await getJson<DayBundle>(owner.token, `${BASE}/day?date=${date}&${GOAL_QUERY}`), buildDayBundle(history, { asOf: today(), goal: GOAL }, date), date);
  }
  const workout = history.workouts.at(-1)!;
  const viaRoute = await getJson<WorkoutBundle>(owner.token, `${BASE}/workout?id=${workout.id}&${GOAL_QUERY}`);
  assert.deepEqual(viaRoute, buildWorkoutBundle(history, { asOf: today(), goal: GOAL }, workout.id));
  assert.ok(viaRoute.fields.exercises.length > 0 && viaRoute.hevy_derived);
});

test('sin objetivo, mantenimiento; la semana en curso por defecto; sin hevy no entra nada de hevy', async () => {
  const current = await getJson<WeekBundle>(owner.token, `${BASE}/week`);
  assert.equal(current.weekStart, weekStartOf(today()));
  const week = await getJson<WeekBundle>(owner.token, `${BASE}/week?start=${LAST_WEEK}`);
  assert.equal(week.fields.targets?.value.goal, 'maintain');

  const to = addDays(LAST_WEEK, 6);
  const noHevy = loadHistory(owner.userId, DEFAULT_TIMEZONE, addDays(LAST_WEEK, -METRICS_HISTORY_DAYS), to, { hevy: false });
  assert.deepEqual([noHevy.workouts, noHevy.templates, noHevy.repRanges], [[], [], []]);
  assert.ok(noHevy.weights.length > 0 && noHevy.weights.every((w) => !w.hevy_derived));
  const clean = buildWeekBundle(noHevy, { asOf: today(), goal: GOAL }, LAST_WEEK);
  assert.equal(clean.hevy_derived, false);
  assert.notEqual(clean.fields.tdee, null, 'con los pesos manuales, el tdee pasa la puerta');
  assert.deepEqual(nutritionOnly(clean), clean);
});

test('un payload raro no tumba la ruta: se salta lo que no se entiende', async () => {
  const { userId, token } = testUser('metrics-odd');
  const now = new Date();
  const payload = {
    exercises: [
      { exercise_template_id: 'syn-odd', title: 'Raro', sets: [{ type: 'superset', weight_kg: 50, reps: 5, rpe: 8 }, { reps: 'diez' }, 'nada'] },
      { title: 'sin plantilla' },
      { exercise_template_id: 'syn-sin-series', sets: null },
    ],
  };
  getDb()
    .insert(hevyWorkout)
    .values({ userId, id: 'syn-odd-w', title: null, startTime: new Date(Date.parse(`${LAST_WEEK}T10:00:00Z`)), endTime: null, updatedAt: now, payloadJson: JSON.stringify(payload), syncedAt: now })
    .run();
  getDb()
    .insert(hevyWorkout)
    .values({ userId, id: 'syn-corrupt-w', title: 'Roto', startTime: new Date(Date.parse(`${LAST_WEEK}T12:00:00Z`)), endTime: null, updatedAt: now, payloadJson: '{"exercises": [', syncedAt: now })
    .run();
  assert.deepEqual((await getJson<WorkoutBundle>(token, `${BASE}/workout?id=syn-corrupt-w`)).fields.exercises, []);
  const bundle = await getJson<WorkoutBundle>(token, `${BASE}/workout?id=syn-odd-w`);
  assert.deepEqual(
    bundle.fields.exercises.map((e) => [e.value.templateId, e.value.type, e.value.sets.map((s) => [s.type, s.reps])]),
    [
      ['syn-odd', 'weight_reps', [['normal', 5]]],
      ['syn-sin-series', 'weight_reps', []],
    ],
  );
  assert.equal(bundle.fields.workout?.value.durationMin, 0);
});

test('validación de la query y del perfil', async () => {
  const bad = [
    `${BASE}/week?start=2026-13-01`,
    `${BASE}/week?start=${addDays(today(), 14)}`,
    `${BASE}/week?goal=shred`,
    `${BASE}/week?goal=cut&rate=2`,
    `${BASE}/week?goal=cut&rate=-0.5`,
    `${BASE}/day?date=ayer`,
    `${BASE}/day?date=${addDays(today(), 3)}`,
    `${BASE}/workout`,
    `${BASE}/workout?id=${'x'.repeat(65)}`,
  ];
  for (const path of bad) assert.equal((await get(owner.token, path)).status, 400, path);
  const thisYear = Number(today().slice(0, 4));
  const badProfiles = [{ ...PROFILE, heightCm: 50 }, { ...PROFILE, birthYear: thisYear }, { ...PROFILE, sex: 'other' }, { ...PROFILE, extra: 1 }, { sex: 'male' }, null];
  for (const body of badProfiles) assert.equal((await put(owner.token, `${BASE}/profile`, body)).status, 400, JSON.stringify(body));
  assert.equal((await put(owner.token, `${BASE}/profile`, { sex: null, birthYear: null, heightCm: null })).status, 204, 'se puede borrar');
  assert.equal((await put(owner.token, `${BASE}/profile`, PROFILE)).status, 204);
});

test('cada titular ve solo lo suyo', async () => {
  const other = testUser('metrics-other');
  const week = await getJson<WeekBundle>(other.token, `${BASE}/week?start=${LAST_WEEK}`);
  assert.deepEqual([week.fields.weight, week.fields.training, week.fields.exercises, week.fields.prs], [null, null, [], []]);
  assert.equal(week.fields.intake?.value.unloggedDays, 7);
  assert.ok(week.fields.intake?.value.days.every((d) => d.kcal === null && d.protein === null), 'sin registrar no es cero');
  assert.equal((await get(other.token, `${BASE}/workout?id=${history.workouts[0]!.id}`)).status, 404);
  assert.deepEqual(await getJson(other.token, `${BASE}/profile`), { sex: null, birthYear: null, heightCm: null });
});

// sexo, nacimiento y altura son datos de salud como el peso: se van con el consentimiento, solo los del titular
test('retirar el consentimiento de salud borra el perfil corporal, con su recuento en la auditoría', async () => {
  const { userId, token } = testUser('metrics-withdraw');
  assert.equal((await put(token, `${BASE}/profile`, PROFILE)).status, 204);
  assert.equal((await post(token, '/api/consents/withdraw', { kind: 'health_data' })).status, 204);
  assert.equal((await post(token, '/api/consents', { kind: 'health_data', version: CONSENT_VERSION, textSha256: 'c'.repeat(64) })).status, 204);
  assert.deepEqual(await getJson(token, `${BASE}/profile`), EMPTY_BODY_PROFILE);
  const audit = getDb().select({ counts: auditLog.counts }).from(auditLog).where(and(eq(auditLog.userId, userId), eq(auditLog.action, 'health.purge'))).all();
  assert.deepEqual(
    audit.map((row) => row.counts?.bodyProfile),
    [1],
  );
  assert.deepEqual(await getJson(owner.token, `${BASE}/profile`), PROFILE, 'el de otro titular sigue');
});

test('el objetivo vive en el servidor: el bundle lo usa por defecto y la query lo sustituye', async () => {
  const { userId, token } = testUser('metrics-goal');
  store(userId, history);
  assert.equal((await put(token, `${BASE}/profile`, PROFILE)).status, 204);
  assert.deepEqual(await getJson(token, `${BASE}/goal`), { goal: null, targets: null });
  for (const body of [{ kind: 'cut', ratePctPerWeek: 2 }, { kind: 'shred', ratePctPerWeek: 0.5 }, { kind: 'cut' }, { ...GOAL, extra: 1 }, null])
    assert.equal((await put(token, `${BASE}/goal`, body)).status, 400, JSON.stringify(body));
  assert.equal((await put(token, `${BASE}/goal`, GOAL)).status, 204);
  assert.deepEqual(await getJson(token, `${BASE}/goal`), { goal: GOAL, targets: null });
  assert.deepEqual(await getJson<WeekBundle>(token, `${BASE}/week?start=${LAST_WEEK}`), buildWeekBundle(history, { asOf: today(), goal: GOAL }, LAST_WEEK));
  assert.equal((await getJson<WeekBundle>(token, `${BASE}/week?start=${LAST_WEEK}&goal=maintain`)).fields.targets?.value.goal, 'maintain');
});

test('objetivos propios: las reglas del motor frente a la semana en curso, 422 con los motivos y vuelta a los calculados', async () => {
  const { userId, token } = testUser('metrics-targets');
  store(userId, history);
  const current = await getJson<WeekBundle>(token, `${BASE}/week`);
  const base = (current.fields.nextTargets ?? current.fields.targets)!.value;
  const valid = { kcal: Math.round(base.kcal), proteinG: Math.round(base.weightKg * 1.8), fatG: Math.ceil(Math.max(base.weightKg * 0.6, (base.kcal * 0.2) / 9)) + 5 };
  const saved = await put(token, `${BASE}/targets`, valid);
  assert.equal(saved.status, 200);
  const view = (await saved.json()) as GoalResponse;
  assert.deepEqual({ ...view.targets, setAt: 0 }, { ...valid, carbsG: Math.round(((valid.kcal - 4 * valid.proteinG - 9 * valid.fatG) / 4) * 10) / 10, source: 'manual', setAt: 0 });
  assert.deepEqual(view.goal, { kind: 'maintain', ratePctPerWeek: 0 }, 'sin objetivo elegido, mantener');

  const rejected: [Record<string, number>, string][] = [
    [{ ...valid, kcal: Math.floor(base.floorKcal) - 50 }, 'kcal_floor'],
    [{ ...valid, proteinG: Math.round(base.weightKg) }, 'protein_range'],
    [{ ...valid, fatG: 10 }, 'fat_min'],
    [{ ...valid, kcal: Math.round(base.tdeeKcal + base.weightKg * 10) }, 'kcal_rate'],
  ];
  for (const [body, issue] of rejected) {
    const res = await put(token, `${BASE}/targets`, body);
    assert.equal(res.status, 422, issue);
    const error = (await res.json()) as TargetsErrorResponse;
    assert.ok(error.error === 'targets' && error.issues.includes(issue as never), `${issue}: ${error.issues.join(',')}`);
  }
  for (const body of [{ ...valid, kcal: 100 }, { ...valid, kcal: 2000.5 }, { ...valid, carbsG: 200 }, { kcal: 2000 }])
    assert.equal((await put(token, `${BASE}/targets`, body)).status, 400, JSON.stringify(body));
  const empty = testUser('metrics-targets-empty');
  assert.deepEqual(await (await put(empty.token, `${BASE}/targets`, valid)).json(), { error: 'targets', issues: ['no_reference'] }, 'sin peso no hay con qué compararlos');

  assert.equal((await del(token, `${BASE}/targets`)).status, 204);
  assert.deepEqual(await getJson(token, `${BASE}/goal`), { goal: { kind: 'maintain', ratePctPerWeek: 0 }, targets: null });
});
