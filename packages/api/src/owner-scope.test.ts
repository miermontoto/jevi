// trinquete de aislamiento entre titulares: toda query de drizzle sobre una tabla de usuario (las del schema con
// user_id, más users) vive en una función exportada cuyo primer parámetro es `userId` y que filtra por él
// (eq(<tabla>.userId, userId), o eq(users.id, userId)); un insert solo necesita recibirlo. lo que no puede ir por
// titular queda fijado abajo con su porqué. solo encoge: una entrada que ya no se da también falla.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const SRC = dirname(fileURLToPath(import.meta.url));
const SCHEMA = join(SRC, 'db/schema.ts');
// capas con acceso a la db (routes llega a ella a través de estas)
const SCANNED_DIRS = ['queries', 'services'] as const;
const OWNER_TABLE = 'users';
const OWNER_PARAM = 'userId';

// queries por titular toleradas ('fichero:export → tabla'), cada una con su porqué.
const OWNER_BASELINE: Readonly<Record<string, string>> = {
  'queries/users.ts:findUserByOidcSub → users': 'login: el sub de mier id resuelve al titular antes de que haya sesión',
  'queries/users.ts:createUser → users': 'alta: la fila del propio titular no tiene titular previo',
  'queries/sessions.ts:isReadonlySession → authSession': 'la sesión se resuelve por su token secreto, que es la propia credencial',
};

const EXPORT_SPLIT_RE = /^(?=export )/m;
const TABLE_RE = /^export const (\w+) = sqliteTable\(/;
const USER_ID_COLUMN = "'user_id'";
const NAME_RE = /^export (?:async )?(?:function|const) (\w+)/;
const FIRST_PARAM_RE = /^export (?:async )?(?:function \w+|const \w+ = (?:async )?)\(\s*(\w+)/;
const BUILDER_RE = /\.(from|update|delete|insert)\((\w+)\)/g;

// cada `export` de un fichero con su texto hasta el siguiente
const exportChunks = (text: string): string[] => text.split(EXPORT_SPLIT_RE).filter((chunk) => chunk.startsWith('export '));

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? sources(join(dir, d.name)) : d.name.endsWith('.ts') && !d.name.endsWith('.test.ts') ? [join(dir, d.name)] : [],
  );

// tabla de usuario → la columna que la ata al titular
const ownerKeys = new Map<string, string>([
  [OWNER_TABLE, 'id'],
  ...exportChunks(readFileSync(SCHEMA, 'utf8')).flatMap((chunk): [string, string][] => {
    const table = TABLE_RE.exec(chunk)?.[1];
    return table && chunk.includes(USER_ID_COLUMN) ? [[table, OWNER_PARAM]] : [];
  }),
]);

const checked = SCANNED_DIRS.flatMap((dir) => sources(join(SRC, dir))).flatMap((file) =>
  exportChunks(readFileSync(file, 'utf8')).flatMap((chunk) => {
    const name = NAME_RE.exec(chunk)?.[1] ?? '?';
    const scoped = FIRST_PARAM_RE.exec(chunk)?.[1] === OWNER_PARAM;
    return [...chunk.matchAll(BUILDER_RE)]
      .filter(([, , table]) => ownerKeys.has(table!))
      .map(([, op, table]) => ({
        key: `${relative(SRC, file)}:${name} → ${table}`,
        ok: scoped && (op === 'insert' || chunk.includes(`eq(${table}.${ownerKeys.get(table!)}, ${OWNER_PARAM})`)),
      }));
  }),
);

test('el schema tiene tablas de usuario y hay queries que revisar', () => {
  assert.ok(ownerKeys.has('consents') && ownerKeys.has('authSession'), 'no se detectan las tablas con user_id del schema');
  assert.ok(checked.length > 0, 'no se detecta ninguna query sobre tablas de usuario');
});

test('toda query sobre una tabla de usuario va por titular fuera de OWNER_BASELINE, y el baseline se poda', () => {
  const unscoped = [...new Set(checked.filter((q) => !q.ok).map((q) => q.key))].sort();
  assert.deepEqual(unscoped, Object.keys(OWNER_BASELINE).sort(), 'query sin titular: recibe userId primero y filtra por él, o fíjala en OWNER_BASELINE con su porqué');
});
