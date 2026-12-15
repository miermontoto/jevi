// probe-routine contra el hevy falso (nunca el de verdad), en el proceso (lanzar el cli llamaría a la red de verdad) y
// el cli aparte solo para su uso: leer no escribe, --put se niega sin la marca y con ella hace un PUT idéntico con su
// deriva, y la salida solo lleva claves y recuentos
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, afterEach, test } from 'node:test';
import { closeDb } from '../db/connection.js';
import { probeRoutine } from '../services/routines.js';
import { makeRoutine } from '../testing/fake-hevy.js';
import { BENCH, routineTestEnv } from '../testing/routine-env.js';
import { HEVY_PROBE_TITLE_MARK } from '../constants.js';
import { routineProbeLines } from './routine-probe-lines.js';

const { fake, cleanup, progressing, puts } = routineTestEnv('jevi-probe-routine-');
after(cleanup);
afterEach(() => {
  fake.state.routinePutTransform = null;
});

const CLI = fileURLToPath(new URL('./probe-routine.ts', import.meta.url));
const run = (...args: string[]) => {
  closeDb();
  return spawnSync(process.execPath, [...process.execArgv, CLI, ...args], { env: process.env, encoding: 'utf8' });
};
// todo valor de la rutina que podría filtrarse: textos que no son nombres de clave y números de más de una cifra
const valuesOf = (node: unknown, keys = new Set<string>()): string[] => {
  if (Array.isArray(node)) return node.flatMap((item) => valuesOf(item, keys));
  if (node && typeof node === 'object') return Object.entries(node).flatMap(([key, value]) => (keys.add(key), valuesOf(value, keys)));
  const text = String(node);
  return (typeof node === 'string' && !keys.has(text)) || (typeof node === 'number' && text.length > 1) ? [text] : [];
};
const markAndProbe = async (sub: string, notes: string | null = null) => {
  const user = await progressing(sub, { notes });
  const live = fake.routine(user.hevyUser, user.routineId)!;
  live.title = `${live.title} ${HEVY_PROBE_TITLE_MARK}`;
  return { ...user, live };
};

test('por defecto solo lee: la forma de la rutina sin PUT, también de una recién creada si hay un solo enlace activo', async () => {
  const user = await progressing('probe-read');
  const sent = puts();
  const probe = await probeRoutine(user.routineId);
  assert.ok(probe.result === 'read');
  assert.equal(probe.before.notes, true);
  assert.ok(probe.before.routine.includes('future_field') && probe.before.routine.includes('folder_id'));
  assert.deepEqual(probe.before.exercises.map((e) => e.sets), [4, 4]);
  assert.ok(probe.before.exercises[0]!.setKeys.includes('rep_range'));
  // duplicada en hevy después de la última sync: sin copia, el único enlace activo
  fake.setRoutines(user.hevyUser, [fake.routine(user.hevyUser, user.routineId)!, makeRoutine('rt-probe-new', [{ template: BENCH, weightKg: 60, repMin: 8, repMax: 10 }])]);
  assert.equal((await probeRoutine('rt-probe-new')).result, 'read');
  assert.equal(puts(), sent, 'ningún PUT');
});

test('--put se niega sin la marca en el título y no escribe', async () => {
  const user = await progressing('probe-unmarked');
  const sent = puts();
  const probe = await probeRoutine(user.routineId, { put: true });
  assert.equal(probe.result, 'unmarked');
  assert.equal(puts(), sent);
  assert.match(routineProbeLines(probe).join('\n'), /\[jevi-probe\]/);
  assert.equal((await probeRoutine('rt-desconocida')).result, 'not_found', 'con varios enlaces activos, solo el que tiene la copia');
});

test('--put con la marca: un PUT idéntico (sin notas si el GET no las trae) y la deriva si hevy pierde un campo', async () => {
  const user = await markAndProbe('probe-put');
  fake.state.routinePutTransform = (routine) => {
    delete (routine as Record<string, unknown>).future_field;
  };
  const sent = puts();
  const probe = await probeRoutine(user.routineId, { put: true });
  assert.ok(probe.result === 'written');
  assert.equal(puts(), sent + 1, 'un solo PUT');
  assert.equal(probe.before.notes, false);
  assert.ok(!('notes' in (fake.state.routinePuts.at(-1) as { routine: object }).routine), 'lo que el GET no trae no se envía');
  assert.deepEqual(probe.drift, ['routine.future_field']);
  assert.ok(probe.after && !probe.after.routine.includes('future_field'));
  assert.match(routineProbeLines(probe).join('\n'), /deriva: routine\.future_field/);

  fake.state.routinePutTransform = null;
  const clean = await markAndProbe('probe-put-clean', 'nota de la copia');
  const same = await probeRoutine(clean.routineId, { put: true });
  assert.ok(same.result === 'written' && same.before.notes);
  assert.deepEqual(same.drift, []);
});

test('la salida solo lleva claves y recuentos: ningún valor, título ni peso de la rutina', async () => {
  const user = await markAndProbe('probe-values', 'nota-secreta');
  const before = structuredClone(user.live);
  const lines = [...routineProbeLines(await probeRoutine(user.routineId)), ...routineProbeLines(await probeRoutine(user.routineId, { put: true }))].join('\n');
  const values = [...valuesOf(before), ...valuesOf(fake.routine(user.hevyUser, user.routineId))];
  assert.ok(values.includes('nota-secreta') && values.includes('100') && values.includes(before.title!));
  assert.deepEqual(values.filter((value) => lines.includes(value)), []);
});

test('el cli: sin id, con otro argumento o una opción desconocida sale con su uso', () => {
  for (const args of [[], ['a', 'b'], ['--put'], ['--force']]) {
    const usage = run(...args);
    assert.equal(usage.status, 2, args.join(' '));
    assert.match(usage.stderr, /uso: probe-routine <routineId> \[--put\]/);
  }
});
