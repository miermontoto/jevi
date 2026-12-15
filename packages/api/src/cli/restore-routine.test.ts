// restore-routine contra el hevy falso (nunca el de verdad): la lógica en el proceso (lanzar el cli llamaría a la red de
// verdad) y el cli aparte solo para su uso. vuelve a escribir la rutina de antes del PUT, se niega si cambió desde
// entonces salvo con --force, y verifica con el re-GET
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, afterEach, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDb, getDb } from '../db/connection.js';
import { hevyConnection, routineProposal } from '../db/schema.js';
import { getHevyRoutine } from '../queries/hevy.js';
import { ROUTINE_READ_ONLY } from '../services/hevy/routine-body.js';
import { restoreRoutineProposal } from '../services/routines.js';
import { routineTestEnv } from '../testing/routine-env.js';

const { fake, cleanup, decided, progressing, puts } = routineTestEnv('jevi-restore-routine-');
after(cleanup);
afterEach(() => {
  fake.state.routinePutTransform = null;
});

const CLI = fileURLToPath(new URL('./restore-routine.ts', import.meta.url));
const run = (...args: string[]) => {
  closeDb();
  return spawnSync(process.execPath, [...process.execArgv, CLI, ...args], { env: process.env, encoding: 'utf8' });
};
type Json = Record<string, unknown> & { exercises: (Record<string, unknown> & { sets: Record<string, unknown>[] })[] };
// la rutina sin lo que pone hevy (id, fechas, index, títulos de ejercicio): lo que se puede comparar tras escribirla
const writable = (routine: unknown) => {
  const { exercises, ...rest } = structuredClone(routine) as Json;
  const drop = (o: Record<string, unknown>, keys: ReadonlySet<string>) => Object.fromEntries(Object.entries(o).filter(([key]) => !keys.has(key)));
  return { ...drop(rest, ROUTINE_READ_ONLY.routine), exercises: exercises.map(({ sets, ...e }) => ({ ...drop(e, ROUTINE_READ_ONLY.exercise), sets: sets.map((set) => drop(set, ROUTINE_READ_ONLY.set)) })) };
};

async function applied(sub: string) {
  const user = await progressing(sub);
  const before = structuredClone(fake.routine(user.hevyUser, user.routineId));
  assert.equal((await decided(user.token, user.proposal)).status, 'applied');
  return { ...user, before };
}

test('restaura la rutina de antes del PUT por el mismo GET → PUT → re-GET, y guarda la copia', async () => {
  const user = await applied('restore');
  const sent = puts();
  assert.equal(await restoreRoutineProposal(user.proposal.id), 'restored');
  assert.equal(puts(), sent + 1);
  const now = fake.routine(user.hevyUser, user.routineId)!;
  assert.deepEqual(writable(now), writable(user.before), 'la rutina vuelve a la de antes (notas y lo desconocido incluidos)');
  assert.ok(Date.parse(now.updated_at!) > Date.parse(user.before!.updated_at!));
  assert.equal(getHevyRoutine(user.userId, user.routineId)?.updatedAt?.getTime(), Date.parse(now.updated_at!), 'la copia de la sync, al día');
  assert.equal(getDb().select().from(routineProposal).where(eq(routineProposal.id, user.proposal.id)).get()?.status, 'applied', 'la propuesta no cambia');
});

test('si la rutina cambió desde la escritura de jevi se niega sin PUT; --force la restaura igual', async () => {
  const user = await applied('restore-changed');
  const live = fake.routine(user.hevyUser, user.routineId)!;
  live.title = 'editada en hevy';
  live.updated_at = new Date(Date.parse(live.updated_at!) + 60_000).toISOString();
  const sent = puts();
  assert.equal(await restoreRoutineProposal(user.proposal.id), 'changed');
  assert.equal(puts(), sent, 'ningún PUT');
  assert.equal(await restoreRoutineProposal(user.proposal.id, { force: true }), 'restored');
  assert.deepEqual(writable(fake.routine(user.hevyUser, user.routineId)), writable(user.before));
});

test('el re-GET de la restauración decide: lo guardado distinto de lo enviado es drift', async () => {
  const user = await applied('restore-drift');
  fake.state.routinePutTransform = (routine) => {
    routine.exercises!.pop();
  };
  assert.equal(await restoreRoutineProposal(user.proposal.id), 'drift');
});

test('sin propuesta, sin PUT que deshacer o sin enlace activo no llama a hevy', async () => {
  const pending = await progressing('restore-pending');
  const calls = fake.calls.length;
  assert.equal(await restoreRoutineProposal(999_999), 'not_found');
  assert.equal(await restoreRoutineProposal(pending.proposal.id), 'nothing_to_restore', 'nunca salió un PUT');
  assert.equal(fake.calls.length, calls);
  const user = await applied('restore-broken');
  getDb().update(hevyConnection).set({ status: 'broken' }).where(eq(hevyConnection.userId, user.userId)).run();
  const before = fake.calls.length;
  assert.equal(await restoreRoutineProposal(user.proposal.id), 'disconnected');
  assert.equal(fake.calls.length, before);
});

test('el cli: sin id, con otro argumento o un id raro sale con su uso', () => {
  for (const args of [[], ['abc'], ['1', '2'], ['--force'], ['0']]) {
    const usage = run(...args);
    assert.equal(usage.status, 2, args.join(' '));
    assert.match(usage.stderr, /uso: restore-routine <proposalId> \[--force\]/);
  }
});
