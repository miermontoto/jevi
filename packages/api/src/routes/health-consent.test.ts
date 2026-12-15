// comida y peso bajo el consentimiento de salud, como hevy: sin él, 403 { error: 'consent' } en cada ruta (la tabla
// sale de los routers: una ruta nueva entra sola) sin tocar las de cuenta; retirarlo purga lo del titular en la misma
// petición, compuesto con la purga de hevy, y lo apunta con recuentos; volver a consentir empieza de cero. toda tabla
// de usuario (también las de los objetos de tablas de oauth-as y runner-host) la borra una de las purgas, cae en
// cascada desde una que sí, o queda exenta con su porqué
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { and, count, eq, getTableColumns } from 'drizzle-orm';
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core';
import { createBlobStore } from '@platform/media';
import {
  CONSENT_ERROR,
  type DayLogResponse,
  type RecipesResponse,
  type SavedMealsResponse,
  type UserFoodsResponse,
  type WeightsResponse,
} from '@jevi/contracts';
import type { Hono } from 'hono';
import app from '../app.js';
import { getDb } from '../db/connection.js';
import {
  agentFoodRef,
  agentReply,
  auditLog,
  dayLog,
  deletionLedger,
  meal,
  mealEstimate,
  mealItem,
  mealPhoto,
  offSeen,
  recipe,
  recipeItem,
  rhRun,
  savedMeal,
  savedMealItem,
  userFood,
  userGoal,
  users,
  weeklyEvaluation,
  weeklyProposal,
  weightEntry,
  workoutEvaluation,
} from '../db/schema.js';
import { config } from '../config.js';
import { HEALTH_USER_COLUMNS, purgeHealthData } from '../queries/health.js';
import { getOffProduct } from '../queries/off.js';
import { getUser } from '../queries/users.js';
import { prepareMealPhoto } from '../services/agent/photos.js';
import { PHOTO } from '../testing/agent-env.js';
import { logEverything, OFF_PRODUCT, SEED_DAY, SEED_EAN } from '../testing/account-env.js';
import { consentRequest, testUser } from '../testing/hevy-env.js';
import { schemaTables, userTables } from '../testing/schema-tables.js';
import { FIXTURE_FOODS, nutritionTestEnv } from '../testing/nutrition-env.js';
import { SESSION_COOKIE } from '../constants.js';
import foods from './foods.js';
import mealEstimates from './meal-estimates.js';
import meals from './meals.js';
import recipes from './recipes.js';
import savedMeals from './saved-meals.js';
import weekly from './weekly.js';
import weights from './weights.js';
import workouts from './workouts.js';
import type { AppEnv } from '../app-env.js';

const { off, cleanup } = nutritionTestEnv('jevi-health-consent-');
after(cleanup);

const DAY = SEED_DAY;
const EAN = SEED_EAN;
const MIDDLEWARE = 'ALL';
const PARAMS: Readonly<Record<string, string>> = { ':date': DAY, ':id': '1' };
// los routers de salud con su montaje en app.ts
const HEALTH_ROUTERS: readonly [string, Hono<AppEnv>][] = [
  ['/api/foods', foods],
  ['/api', meals],
  ['/api/weights', weights],
  ['/api/meal-estimates', mealEstimates],
  ['/api/recipes', recipes],
  ['/api/saved-meals', savedMeals],
  ['/api/weekly', weekly],
  ['/api/workouts', workouts],
];

const WRITE = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const get = (token: string, path: string) => app.request(path, { headers: cookie(token) });
const send = (token: string, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...cookie(token), ...WRITE }, body: body === undefined ? undefined : JSON.stringify(body) });

const OWNED_TABLES = {
  mealItems: mealItem,
  meals: meal,
  dayLogs: dayLog,
  userFoods: userFood,
  offSeen,
  weights: weightEntry,
  mealEstimates: mealEstimate,
  mealPhotos: mealPhoto,
  agentRuns: rhRun,
  agentFoodRefs: agentFoodRef,
  agentReplies: agentReply,
  savedMealItems: savedMealItem,
  savedMeals: savedMeal,
  recipeItems: recipeItem,
  recipes: recipe,
  goals: userGoal,
  weeklyEvaluations: weeklyEvaluation,
  weeklyProposals: weeklyProposal,
  workoutEvaluations: workoutEvaluation,
} as const;
const PHOTO_SHA = prepareMealPhoto(PHOTO.bytes).sha256;
const blobs = () => createBlobStore({ root: config.mediaDir });
const rowsOf = (userId: number) =>
  Object.fromEntries(
    Object.entries(OWNED_TABLES).map(([name, table]) => [name, getDb().select({ n: count() }).from(table).where(eq(table.userId, userId)).get()?.n ?? 0]),
  );

const gatedRoutes = HEALTH_ROUTERS.flatMap(([base, router]) =>
  router.routes
    .filter((route) => route.method !== MIDDLEWARE)
    .map((route) => ({ method: route.method, path: route.path === '/' ? base : `${base}${route.path.replace(/:\w+/g, (param) => PARAMS[param] ?? param)}` })),
);

const withdraw = (token: string) => send(token, 'POST', '/api/consents/withdraw', { kind: 'health_data' });

test('sin consentimiento, cada ruta de comida y peso responde 403 consent; las de cuenta siguen abiertas', async () => {
  const { token } = testUser('no-consent', { consent: false });
  assert.ok(gatedRoutes.some((route) => route.method === 'GET' && route.path === '/api/foods/search'), 'la tabla sale de los routers');
  for (const { method, path } of gatedRoutes) {
    const res = await send(token, method, path, method === 'GET' || method === 'DELETE' ? undefined : {});
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.deepEqual(await res.json(), { error: CONSENT_ERROR }, `${method} ${path}`);
  }
  assert.equal((await get(token, '/api/me')).status, 200);
  assert.equal((await get(token, '/api/hevy')).status, 200);
  assert.equal((await get(token, '/api/hevy/workouts')).status, 403, 'los entrenos de hevy también son datos de salud');
});

test('retirarlo purga en la misma petición solo lo del titular, hevy incluido, con recuentos y sin valores', async () => {
  off.put(EAN, OFF_PRODUCT);
  const owner = testUser('purge-owner');
  const other = testUser('purge-other');
  await logEverything(owner.userId, owner.token);
  await logEverything(other.userId, other.token);
  const before = rowsOf(other.userId);
  assert.deepEqual(rowsOf(owner.userId), {
    mealItems: 1,
    meals: 1,
    dayLogs: 1,
    userFoods: 1,
    offSeen: 1,
    weights: 2,
    mealEstimates: 1,
    mealPhotos: 1,
    agentRuns: 1,
    agentFoodRefs: 1,
    agentReplies: 1,
    savedMealItems: 1,
    savedMeals: 1,
    recipeItems: 1,
    recipes: 1,
    goals: 1,
    weeklyEvaluations: 1,
    weeklyProposals: 1,
    workoutEvaluations: 1,
  });

  assert.equal((await withdraw(owner.token)).status, 204);
  assert.deepEqual(rowsOf(owner.userId), Object.fromEntries(Object.keys(OWNED_TABLES).map((name) => [name, 0])));
  assert.deepEqual(rowsOf(other.userId), before, 'lo de otro titular no se toca');
  assert.ok(getOffProduct(EAN), 'la caché compartida de off se queda');
  assert.ok(await blobs().has(PHOTO_SHA), 'el blob de la misma foto sigue: otro titular lo cita');
  assert.equal((await withdraw(other.token)).status, 204);
  assert.equal(await blobs().has(PHOTO_SHA), false, 'sin nadie que lo cite, el blob se va con la purga');

  const audit = getDb().select().from(auditLog).where(and(eq(auditLog.userId, owner.userId), eq(auditLog.action, 'health.purge'))).all();
  assert.deepEqual(
    audit.map((row) => row.counts),
    [
      {
        // el peso de hevy y la evaluación del entreno (hevy_derived): la purga de hevy va antes
        hevy: 2,
        mealPhotos: 1,
        mealEstimates: 1,
        agentRuns: 1,
        agentFoodRefs: 1,
        agentReplies: 1,
        weeklyProposals: 1,
        weeklyEvaluations: 1,
        workoutEvaluations: 0,
        goals: 1,
        mealItems: 1,
        meals: 1,
        savedMealItems: 1,
        savedMeals: 1,
        recipeItems: 1,
        recipes: 1,
        dayLogs: 1,
        userFoods: 1,
        offSeen: 1,
        weights: 1,
        bodyProfile: 0,
      },
    ],
  );
  const ledger = getDb().select({ scope: deletionLedger.scope }).from(deletionLedger).where(eq(deletionLedger.subject, `user:${owner.userId}`)).all();
  assert.deepEqual(ledger.map((row) => row.scope).sort(), ['health', 'hevy']);
  assert.equal((await get(owner.token, `/api/days/${DAY}`)).status, 403);
});

test('el peso de hevy y el manual del mismo día desaparecen los dos', async () => {
  const { userId, token } = testUser('purge-weights');
  assert.equal((await send(token, 'PUT', `/api/weights/${DAY}`, { kg: 70.2 })).status, 204);
  getDb().insert(weightEntry).values({ userId, localDate: DAY, kg: 70.6, fatPct: null, source: 'hevy', hevyDerived: true, updatedAt: new Date() }).run();
  assert.equal(rowsOf(userId).weights, 2);

  assert.equal((await withdraw(token)).status, 204);
  assert.deepEqual(getDb().select().from(weightEntry).where(eq(weightEntry.userId, userId)).all(), []);
});

test('volver a consentir empieza con el registro vacío y funciona', async () => {
  off.put(EAN, OFF_PRODUCT);
  const { userId, token } = testUser('purge-regrant');
  await logEverything(userId, token);
  assert.equal((await withdraw(token)).status, 204);
  assert.equal((await send(token, 'POST', '/api/consents', consentRequest('health_data'))).status, 204);

  const empty = (await (await get(token, `/api/days/${DAY}`)).json()) as DayLogResponse;
  assert.deepEqual([empty.status, empty.meals], ['unlogged', []]);
  assert.deepEqual(((await (await get(token, `/api/weights?from=${DAY}&to=${DAY}`)).json()) as WeightsResponse).entries, []);
  assert.deepEqual(((await (await get(token, '/api/foods/mine')).json()) as UserFoodsResponse).foods, []);
  assert.deepEqual(((await (await get(token, '/api/recipes')).json()) as RecipesResponse).recipes, []);
  assert.deepEqual(((await (await get(token, '/api/saved-meals')).json()) as SavedMealsResponse).meals, []);
  assert.equal((await get(token, `/api/foods/item?ref=off:${EAN}`)).status, 404, 'el escaneo de antes ya no abre la caché');

  const logged = await send(token, 'POST', '/api/meals', { localDate: DAY, slot: 'dinner', items: [{ ref: FIXTURE_FOODS.banana, grams: 120, basis: 'grams' }] });
  assert.equal(logged.status, 201);
  assert.equal(((await logged.json()) as DayLogResponse).meals.length, 1);
});

// las tablas de usuario que no borra ninguna purga de datos, cada una con su porqué
const PURGE_EXEMPT: Readonly<Record<string, string>> = {
  users: 'el titular: se borra con la cuenta (j7a)',
  authSession: 'sesiones de la cuenta, sin datos de salud',
  consents: 'el ledger de consentimientos se conserva (prueba de la base legal)',
  auditLog: 'solo acciones y recuentos, nunca valores',
  runnerNotice: 'avisos de vinculación (máquina y fecha), sin datos de salud; se borran al desvincular',
  rhRunner: 'máquinas vinculadas (etiqueta, versión, anuncio), sin datos de salud; se borran al desvincular o con la cuenta',
  oauthCode: 'codes de vincular un runner (un minuto), sin datos de salud',
  oauthAccessToken: 'credenciales del daemon y tokens per-run, sin datos de salud; cancelar un run revoca el suyo',
  oauthRefreshToken: 'credenciales del daemon, sin datos de salud; desvincular las revoca',
  runnerClient: 'el cliente dcr de cada máquina que vinculó, sin datos de salud; se borra con la cuenta',
};
// las purgas por titular: salud y hevy (retirar el consentimiento de salud) e ia (retirar el de ia)
const PURGE_SOURCES = ['../queries/health.ts', '../queries/hevy.ts', '../queries/agent.ts'] as const;
const PURGE_FN_RE = /export const purge(?:Health|Hevy|Ai)Data = [\s\S]*?\n {2}}\);/g;
const DELETE_RE = /\.delete\((\w+)\)/g;
const CASCADE = 'cascade';

// lo que borra una purga y, hasta el punto fijo, lo que cae en cascada desde ello (nunca desde users: eso es la cuenta)
function coveredBy(tables: Map<SQLiteTable, string>, purged: ReadonlySet<string>): Set<string> {
  const covered = new Set(purged);
  const cascades = [...tables].flatMap(([table, name]) =>
    getTableConfig(table)
      .foreignKeys.filter((fk) => fk.onDelete === CASCADE)
      .map((fk) => ({ name, parent: tables.get(fk.reference().foreignTable) })),
  );
  let grew = true;
  while (grew) {
    const next = cascades.filter(({ name, parent }) => !covered.has(name) && parent !== undefined && parent !== 'users' && covered.has(parent));
    next.forEach(({ name }) => covered.add(name));
    grew = next.length > 0;
  }
  return covered;
}

test('toda tabla de usuario la borra una purga del titular, cae en cascada desde una, o está exenta con su porqué', () => {
  const tables = schemaTables();
  const owned = [...userTables(tables).keys()];
  const purged = new Set(
    PURGE_SOURCES.flatMap((file) =>
      [...readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(PURGE_FN_RE)].flatMap(([fn]) => [...fn.matchAll(DELETE_RE)].map(([, table]) => table!)),
    ),
  );
  assert.ok(purged.has('mealEstimate') && purged.has('hevyWorkout') && purged.has('rhRun'), 'las purgas se leen de su fuente');
  assert.ok(owned.includes('rhEvent') && owned.includes('oauthCode'), 'las tablas de los objetos de tablas también cuentan');
  const covered = coveredBy(tables, purged);
  assert.ok(covered.has('rhEvent') && covered.has('rhMessage') && !purged.has('rhEvent'), 'el feed de un run cae con su run');
  assert.deepEqual(
    owned.filter((table) => !covered.has(table) && !(table in PURGE_EXEMPT)),
    [],
    'sin purga, cascada ni exención',
  );
  assert.deepEqual(
    Object.keys(PURGE_EXEMPT).filter((table) => !owned.includes(table) || covered.has(table)),
    [],
    'la exención solo encoge',
  );
});

// las columnas de users que no son datos de salud, cada una con su porqué; las de salud son HEALTH_USER_COLUMNS
// (queries/health.ts), que la purga vacía. una columna nueva entra en una de las dos o el test falla
const USERS_NOT_HEALTH: Readonly<Record<string, string>> = {
  id: 'la clave del titular',
  oidcSub: 'la identidad de mier id',
  email: 'contacto de la cuenta, de mier id',
  name: 'nombre de la cuenta, de mier id',
  locale: 'preferencia de idioma',
  timezone: 'zona para los días locales',
  units: 'preferencia de unidades',
  showcase: 'marca de la cuenta del escaparate',
  createdAt: 'alta de la cuenta',
};
const SAMPLE = { integer: 1990, real: 175.5, text: 'x' } as const;

test('cada columna de users es de salud o no lo es, y la purga de salud vacía todas las de salud', () => {
  const columns = getTableColumns(users);
  const health = new Set<string>(HEALTH_USER_COLUMNS);
  assert.deepEqual(
    Object.keys(columns).filter((key) => health.has(key) === key in USERS_NOT_HEALTH),
    [],
    'sin clasificar (o en las dos listas): añádela a HEALTH_USER_COLUMNS y a la purga, o a USERS_NOT_HEALTH con su porqué',
  );
  assert.deepEqual(Object.keys(USERS_NOT_HEALTH).filter((key) => !(key in columns)), [], 'la lista solo encoge');
  const sample = (key: (typeof HEALTH_USER_COLUMNS)[number]) => {
    const column = columns[key];
    return column.enumValues?.[0] ?? (column.columnType === 'SQLiteReal' ? SAMPLE.real : column.dataType === 'number' ? SAMPLE.integer : SAMPLE.text);
  };
  const { userId } = testUser('health-columns');
  getDb().update(users).set(Object.fromEntries(HEALTH_USER_COLUMNS.map((key) => [key, sample(key)]))).where(eq(users.id, userId)).run();
  const seeded = getUser(userId)!;
  assert.ok(HEALTH_USER_COLUMNS.every((key) => seeded[key] !== null), 'sembradas');
  assert.equal(purgeHealthData(userId).bodyProfile, 1);
  const purged = getUser(userId)!;
  assert.deepEqual(Object.fromEntries(HEALTH_USER_COLUMNS.map((key) => [key, purged[key]])), Object.fromEntries(HEALTH_USER_COLUMNS.map((key) => [key, null])));
  assert.equal(purged.oidcSub, seeded.oidcSub, 'el resto de la cuenta se queda');
});
