// lo que puede tener una cuenta, para los trinquetes de la purga, la exportación y el borrado: logEverything registra
// lo de salud por la api (con lo que dejan los agentes) y seedAccount añade el resto hasta tocar cada tabla del
// titular: hevy (filas sin red, tokens sellados de mentira), la ia con su petición fija, un daemon vinculado y
// confirmado que reclamó el run (segmento, token per-run, evento) y lo que el kit escribe pero jevi aún no usa
// (preguntas, mensajes). pide nutritionTestEnv con OFF_PRODUCT puesto en el off falso
import assert from 'node:assert/strict';
import { MESSAGE_KIND, QUESTION_KIND } from '@platform/runner-host';
import { AGENT_RUN_EVENT_KIND } from '@platform/runner-protocol';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import { agentOptIn, hevyConnection, hevyRoutine, hevyStaleWeek, hevyTemplate, hevyWorkout, rhMessage, rhQuestion, routineProposal, weightEntry } from '../db/schema.js';
import { addAgentReply, recordAgentFoodRefs } from '../queries/agent.js';
import { createMealEstimate } from '../queries/meal-estimates.js';
import { createWeeklyEvaluation, saveUserTargets, upsertWeeklyProposal } from '../queries/weekly.js';
import { createWorkoutEvaluation } from '../queries/workout.js';
import { mealPhotos, prepareMealPhoto } from '../services/agent/photos.js';
import { runnerHost } from '../services/agent/runner.js';
import { grantAiConsent, PHOTO } from './agent-env.js';
import { FIXTURE_FOODS, offProduct } from './nutrition-env.js';
import { pairDaemon, type TestDaemon } from './runner-daemon.js';
import { HEVY_SCOPES, SESSION_COOKIE } from '../constants.js';

export const SEED_DAY = '2026-12-10';
export const SEED_EAN = '8410188012092';
export const OFF_PRODUCT = offProduct('Yogur griego natural', 120, 6, 4, 10);
// lo que no puede salir en una exportación: aparecen tal cual en las filas sembradas
export const SEALED_TOKENS = { access: 'sealed-access-marker', refresh: 'sealed-refresh-marker' } as const;
const AGENT_RUN_ID = 1;
const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const get = (token: string, path: string) => app.request(path, { headers: cookie(token) });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });
const nutrients = (kcal: number) => ({ kcal, protein: 0, carbs: 0, fat: 0, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null });

// todo lo que se puede registrar: comida con línea (guardada también como comida guardada), estado del día, alimento
// propio, receta, escaneo (off_seen), pesos manual y de hevy el mismo día, lo que deja un agente (estimación con su
// foto, su run, alimento visto, respuesta), el objetivo con objetivos propios, una revisión semanal con su propuesta y
// la evaluación de un entreno
export async function logEverything(userId: number, token: string): Promise<void> {
  assert.equal((await send(token, 'POST', '/api/meals', { localDate: SEED_DAY, slot: 'lunch', items: [{ ref: FIXTURE_FOODS.chicken, grams: 150, basis: 'grams' }] })).status, 201);
  assert.equal((await send(token, 'PUT', `/api/days/${SEED_DAY}/completeness`, { completeness: 'complete' })).status, 200);
  assert.equal((await send(token, 'POST', '/api/saved-meals', { name: 'Comida de siempre', localDate: SEED_DAY, slot: 'lunch' })).status, 201);
  const recipeBody = { name: 'Arroz con pollo', servings: 2, items: [{ ref: FIXTURE_FOODS.chicken, grams: 300 }] };
  assert.equal((await send(token, 'POST', '/api/recipes', recipeBody)).status, 201);
  assert.equal((await send(token, 'POST', '/api/foods/mine', { name: 'Tortilla de patatas', brand: null, ean: '8480000160164', servingG: 150, per100: nutrients(190) })).status, 201);
  assert.equal((await get(token, `/api/foods/barcode?ean=${SEED_EAN}`)).status, 200);
  assert.equal((await send(token, 'PUT', `/api/weights/${SEED_DAY}`, { kg: 79.5 })).status, 204);
  getDb().insert(weightEntry).values({ userId, localDate: SEED_DAY, kg: 80.1, fatPct: null, source: 'hevy', hevyDerived: true, updatedAt: new Date() }).run();
  const estimate = createMealEstimate(userId, { localDate: SEED_DAY, slot: 'dinner', input: 'photo', inputText: 'arroz con pollo' });
  await mealPhotos().save(userId, estimate.id, prepareMealPhoto(PHOTO.bytes));
  runnerHost.runs.create({ userId, kind: 'meal', ext: { subjectKind: 'meal_estimate', subjectId: estimate.id } });
  recordAgentFoodRefs(userId, AGENT_RUN_ID, [FIXTURE_FOODS.chicken]);
  addAgentReply(userId, AGENT_RUN_ID, 'listo');
  assert.equal((await send(token, 'PUT', '/api/metrics/goal', { kind: 'cut', ratePctPerWeek: 0.5 })).status, 204);
  saveUserTargets(userId, { kcal: 2100, proteinG: 150, fatG: 70, carbsG: 202.5, source: 'manual', setAt: Date.now() }, false);
  const review = createWeeklyEvaluation(userId, '2026-11-30', 'button')!;
  upsertWeeklyProposal(userId, { evaluationId: review.id, kind: 'targets', subject: '', payload: { kcal: 2100, proteinG: 150, fatG: 70, carbsG: 202.5, reason: 'r' }, hevyDerived: false });
  createWorkoutEvaluation(userId, 'w-purge', 'button');
}

/** cada tabla del titular con al menos una fila suya; devuelve su daemon (con el run reclamado) */
export async function seedAccount(userId: number, token: string): Promise<{ daemon: TestDaemon; runId: string }> {
  await logEverything(userId, token);
  grantAiConsent(userId);
  const db = getDb();
  const now = new Date();
  db.insert(hevyConnection)
    .values({ userId, hevyUserId: `hevy-${userId}`, username: 'lifter', accessEnc: SEALED_TOKENS.access, refreshEnc: SEALED_TOKENS.refresh, expiresAt: now, scopes: HEVY_SCOPES, connectedAt: now })
    .run();
  db.insert(hevyWorkout).values({ userId, id: `w-${userId}`, title: 'Push', startTime: now, endTime: now, updatedAt: now, payloadJson: JSON.stringify({ exercises: [] }), syncedAt: now }).run();
  db.insert(hevyRoutine).values({ userId, id: `r-${userId}`, title: 'Push A', updatedAt: now, payloadJson: JSON.stringify({ exercises: [] }), syncedAt: now }).run();
  db.insert(hevyTemplate).values({ userId, id: 'BENCH', title: 'Bench Press', syncedAt: now }).run();
  db.insert(hevyStaleWeek).values({ userId, weekStart: '2026-12-07', markedAt: now }).run();
  const change = { weightKg: 82.5, repMin: 3, repMax: 5, restSeconds: 180 };
  db.insert(routineProposal)
    .values({
      userId,
      source: 'code',
      routineId: `r-${userId}`,
      exerciseId: 'BENCH',
      basis: `w-${userId}`,
      change,
      before: { ...change, weightKg: 80 },
      evidence: { kind: 'agent', reason: 'r' },
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(agentOptIn).values({ userId, kind: 'weekly', createdAt: now }).run();
  const daemon = await pairDaemon(userId);
  assert.equal((await send(token, 'POST', `/api/agent/machines/${daemon.machine.id}/confirm`)).status, 200);
  const { run } = await daemon.claim();
  assert.ok(run, 'el daemon reclama el run de la estimación');
  assert.equal((await daemon.events(run.id, { segment: run.segment, events: [{ seq: 1, kind: AGENT_RUN_EVENT_KIND.text, body: 'mirando la foto' }] })).status, 200);
  const runRowId = runnerHost.runs.list(userId, {})[0]!.id;
  db.insert(rhQuestion).values({ runId: runRowId, userId, kind: QUESTION_KIND.text, text: '¿cuánto arroz?', expiresAt: now, createdAt: now }).run();
  db.insert(rhMessage).values({ runId: runRowId, userId, kind: MESSAGE_KIND.reply, body: 'unos 200 g', createdAt: now }).run();
  return { daemon, runId: run.id };
}
