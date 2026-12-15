// pullStream: un cliente que se va corta el iterador (nada más se lee de la base), un fallo a medias deja el cuerpo
// en error (el cliente ve la transferencia rota) y entre trozos el bucle de eventos avanza
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pullStream } from './streaming.js';

const CHUNKS = 1_000;
const TICKS = 10;
const ticks = async () => {
  for (let i = 0; i < TICKS; i++) await new Promise((resolve) => setImmediate(resolve));
};

function counted(failAt = Infinity) {
  const state = { pulled: 0, closed: false };
  function* chunks() {
    try {
      for (let i = 0; i < CHUNKS; i++) {
        state.pulled += 1;
        if (i === failAt) throw new Error('page failed');
        yield `chunk ${i};`;
      }
    } finally {
      state.closed = true;
    }
  }
  return { state, chunks: chunks() };
}

test('un cliente que se va cierra el iterador: no se pide ni una página más', async () => {
  const { state, chunks } = counted();
  const reader = pullStream(chunks, () => assert.fail('sin error')).getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'chunk 0;');
  await reader.cancel();
  await ticks();
  assert.ok(state.closed, 'el finally del generador corrió');
  assert.equal(state.pulled, 1);
});

test('un fallo a medias deja el cuerpo en error, nunca un final limpio', async () => {
  const { state, chunks } = counted(1);
  const errors: string[] = [];
  const reader = pullStream(chunks, (err) => errors.push(err.message)).getReader();
  assert.equal((await reader.read()).done, false);
  await assert.rejects(reader.read(), /page failed/);
  assert.deepEqual(errors, ['page failed']);
  assert.ok(state.closed);
});

test('entre trozo y trozo el bucle de eventos avanza', async () => {
  const { chunks } = counted();
  const reader = pullStream(chunks, () => assert.fail('sin error')).getReader();
  await reader.read();
  let ran = false;
  setImmediate(() => (ran = true));
  await reader.read();
  assert.ok(ran, 'un setImmediate pendiente corre antes del trozo siguiente');
  await reader.cancel();
});
