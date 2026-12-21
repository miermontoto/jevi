// trinquete de aislamiento entre titulares: toda query de drizzle sobre una tabla de usuario (las del schema con
// user_id, más users) vive en una función, exportada o no, cuyo primer parámetro es `userId` y que filtra por él
// (eq(<tabla>.userId, userId), eq(users.id, userId) o, en sql crudo, ${<tabla>.userId} = ${userId}); un insert solo
// necesita recibirlo. las tablas salen del schema en tiempo de ejecución (una columna user_id declarada con un
// helper cuenta igual), y en los ficheros con acceso a la db un builder sobre algo que no es una tabla del schema
// también falla (una variable no se puede revisar). lo que no puede ir por titular queda fijado abajo con su
// porqué. solo encoge: una entrada que ya no se da también falla.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { getTableColumns, is } from 'drizzle-orm';
import { SQLiteTable } from 'drizzle-orm/sqlite-core';
import * as schema from './db/schema.js';

const SRC = dirname(fileURLToPath(import.meta.url));
// db/ define las tablas y testing/ siembra datos de prueba; el resto de src/ se revisa entero
const SKIPPED_DIRS: ReadonlySet<string> = new Set(['db', 'testing']);
const OWNER_TABLE = 'users';
const OWNER_PARAM = 'userId';
const OWNER_COLUMN = 'user_id';
const DB_ACCESS = 'getDb';

// queries por titular toleradas ('fichero:función → tabla'), cada una con su porqué.
const OWNER_BASELINE: Readonly<Record<string, string>> = {
  'queries/users.ts:findUserByOidcSub → users': 'login: el sub de mier id resuelve al titular antes de que haya sesión',
  'queries/users.ts:createUser → users': 'alta: la fila del propio titular no tiene titular previo',
  'queries/sessions.ts:sessionCapability → authSession': 'la sesión se resuelve por su token secreto, que es la propia credencial',
  'queries/sessions.ts:sessionCapability → users': 'el sub del titular de esa sesión (el del escaparate la hace de demostración), unido por su user_id',
  'queries/hevy.ts:findHevyConnectionByHevyUser → hevyConnection':
    'el webhook firmado y el enlace oauth llegan con la cuenta de hevy, que es única (UNIQUE(hevy_user_id)) y resuelve al titular',
  'queries/hevy.ts:listDueHevyConnections → hevyConnection': 'el sondeo recorre las conexiones de todos los titulares; cada sync va luego por su titular',
  'queries/hevy.ts:listDueHevyConnections → consents': 'el sondeo descarta a quien no tiene el consentimiento de salud vigente: correlacionado con la conexión de cada titular',
  'queries/agent.ts:listUsersWithActiveRuns → rhRun': 'al arrancar: quién tiene runs vivos, para cancelar los de cada titular sin su consentimiento',
  'queries/agent.ts:pruneAgentRunRows → agentFoodRef': 'retención (90 días, la de los runs): lo que vio un run viejo, de todos los titulares',
  'queries/agent.ts:pruneAgentRunRows → agentReply': 'retención (90 días, la de los runs): la respuesta de un run viejo, de todos los titulares',
  'queries/meal-estimates.ts:expireStaleMealEstimates → mealEstimate': 'retención: la propuesta de comida que nadie confirma ni descarta en 7 días caduca, de todos los titulares',
  'queries/meal-photos.ts:isMealPhotoCited → mealPhoto': 'el blob es por contenido y lo comparten titulares: solo se borra si no lo cita ninguna fila',
  'queries/meal-photos.ts:deleteExpiredMealPhotos → mealPhoto': 'retención de fotos (30 días desde que cerró la estimación), de todos los titulares',
  'queries/meal-photos.ts:deleteExpiredMealPhotos → mealEstimate': 'la subconsulta de la retención: las estimaciones cerradas de antes del corte',
  'queries/hevy.ts:probeRoutineOwners → hevyConnection': 'probe-routine (operador): qué enlace tiene la rutina; la sonda va luego por ese titular',
  'queries/hevy.ts:probeRoutineOwners → hevyRoutine': 'probe-routine (operador): la copia de la rutina dice de qué titular es',
  'queries/routines.ts:getRoutineProposalForOperator → routineProposal': 'restore-routine (operador): la propuesta por su id; lo que escribe va luego por su titular y su enlace',
  'queries/weekly.ts:listAgentOptIns → agentOptIn': 'el tick de los lunes recorre a quien pidió la revisión semanal; cada petición va luego por su titular',
  'queries/weekly.ts:listAgentOptIns → users': 'la zona de cada titular con la petición fija, unida por su user_id',
  'queries/ledger.ts:readLedgerFile → users':
    'replay-ledger compara los titulares (id y sub) de otra base de solo lectura con los del destino para probar que es de la misma instalación; nunca los devuelve a nadie',
  'queries/export.ts:exportPageQuery → ?table':
    'la exportación recorre EXPORT_TABLES y filtra cada una por su columna de titular (users.id o user_id); account.test.ts lo comprueba con dos titulares',
  ...Object.fromEntries(
    ['oauthCode', 'oauthAccessToken', 'oauthRefreshToken', 'rhRunner'].map((table) => [
      `queries/agent.ts:deleteOrphanOAuthClients → ${table}`,
      'borrado de la cuenta: un cliente dcr se comparte entre titulares y solo se borra si no le queda fila de nadie (nunca devuelve filas)',
    ]),
  ),
  ...Object.fromEntries(
    ['hevyConnection', 'hevyRoutine', 'hevyStaleWeek', 'hevyTemplate', 'hevyWorkout', 'weightEntry', 'rhRun', 'routineProposal', 'weeklyProposal', 'weeklyEvaluation', 'workoutEvaluation', 'userGoal'].map((table) => [
      `queries/hevy.ts:purgeAllHevyData → ${table}`,
      'purge-hevy --all (operador): hevy retiró el acceso de la app y se borra lo de hevy de todos los titulares',
    ]),
  ),
};

// cada declaración de primer nivel (exportada o no) con su texto hasta la siguiente
const DECL_SPLIT_RE = /^(?=(?:export )?(?:async )?(?:function|const|let|class|interface|type) )/m;
const NAME_RE = /^(?:export )?(?:async )?(?:function|const|let|class|interface|type) (\w+)/;
const FIRST_PARAM_RE = /^(?:export )?(?:async )?(?:function \w+|const \w+ = (?:async )?)\(\s*(\w+)/;
// builders de drizzle (también los joins y la api relacional) y tablas interpoladas en sql crudo: una tabla de usuario
// unida a otra también filtra por su titular
const BUILDER_RE = /\.(?<op>from|update|delete|insert)\((?<table>\w+)\)|\.(?:inner|left|right|full)Join\((?<joined>\w+),|\.query\.(?<relational>\w+)\./g;
const RAW_TABLE_RE = /\$\{(\w+)\}/g;

const tables = new Map(Object.entries(schema as Record<string, unknown>).filter((entry): entry is [string, SQLiteTable] => is(entry[1], SQLiteTable)));

// tabla de usuario → la propiedad que la ata al titular
const ownerKeys = new Map<string, string>(
  [...tables].flatMap(([name, table]): [string, string][] => {
    if (name === OWNER_TABLE) return [[name, 'id']];
    const owner = Object.entries(getTableColumns(table)).find(([, column]) => column.name === OWNER_COLUMN);
    return owner ? [[name, owner[0]]] : [];
  }),
);

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    if (d.isDirectory()) return SKIPPED_DIRS.has(d.name) ? [] : sources(join(dir, d.name));
    return d.name.endsWith('.ts') && !d.name.endsWith('.test.ts') && !d.name.endsWith('.d.ts') ? [join(dir, d.name)] : [];
  });

const checked = sources(SRC).flatMap((file) => {
  const text = readFileSync(file, 'utf8');
  const dbAccess = text.includes(DB_ACCESS);
  return text
    .split(DECL_SPLIT_RE)
    .filter((chunk) => NAME_RE.test(chunk))
    .flatMap((chunk) => {
      const name = NAME_RE.exec(chunk)?.[1] ?? '?';
      const scoped = FIRST_PARAM_RE.exec(chunk)?.[1] === OWNER_PARAM;
      const key = (table: string) => `${relative(SRC, file)}:${name} → ${table}`;
      const filters = (table: string) =>
        chunk.includes(`eq(${table}.${ownerKeys.get(table)}, ${OWNER_PARAM})`) || chunk.includes(`\${${table}.${ownerKeys.get(table)}} = \${${OWNER_PARAM}}`);
      const builders = [...chunk.matchAll(BUILDER_RE)].map(({ groups }) => ({ op: groups?.op ?? (groups?.joined ? 'join' : 'query'), table: (groups?.table ?? groups?.joined ?? groups?.relational)! }));
      const raw = [...chunk.matchAll(RAW_TABLE_RE)].map((m) => ({ op: 'sql', table: m[1]! })).filter(({ table }) => tables.has(table));
      return [...builders, ...raw].flatMap(({ op, table }) => {
        if (!tables.has(table)) return dbAccess ? [{ key: key(`?${table}`), ok: false }] : [];
        if (!ownerKeys.has(table)) return [];
        return [{ key: key(table), ok: scoped && (op === 'insert' || filters(table)) }];
      });
    });
});

test('el schema tiene tablas de usuario (las de hevy incluidas) y hay queries que revisar', () => {
  ['consents', 'authSession', 'hevyConnection', 'hevyWorkout', 'hevyRoutine', 'hevyTemplate', 'hevyStaleWeek', 'weightEntry', 'userFood', 'meal', 'mealItem', 'dayLog', 'offSeen'].forEach(
    (table) => assert.ok(ownerKeys.has(table), `no se detecta ${table} como tabla con user_id`),
  );
  assert.ok(!ownerKeys.has('deletionLedger'), 'deletion_ledger no es de un titular (sobrevive a su borrado)');
  ['offProduct', 'offPending'].forEach((table) => assert.ok(!ownerKeys.has(table), `${table} es de todos: nunca dice quién escaneó`));
  assert.ok(checked.length > 0, 'no se detecta ninguna query sobre tablas de usuario');
});

test('toda query sobre una tabla de usuario va por titular fuera de OWNER_BASELINE, y el baseline se poda', () => {
  const unscoped = [...new Set(checked.filter((q) => !q.ok).map((q) => q.key))].sort();
  assert.deepEqual(unscoped, Object.keys(OWNER_BASELINE).sort(), 'query sin titular: recibe userId primero y filtra por él, o fíjala en OWNER_BASELINE con su porqué');
});
