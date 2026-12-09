// redirección abierta: ningún returnTo/next sale del origen, ni con los trucos que el parser url normaliza
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROOT_PATH, safeOwnPath } from './index.js';

const ORIGIN = 'https://jevi.mier.info';

test('lo que sale del origen o no es un path vuelve a la raíz', () => {
  const hostile = [
    '/\t/evil.example',
    '/\n/evil.example',
    '//evil.example',
    '/\\evil.example',
    'https://evil.example/x',
    'javascript:alert(1)',
    'http://jevi.mier.info/x',
    '/.//evil.example',
    '/%2e//evil.example',
    '/a/../..//evil.example',
    '',
    null,
    undefined,
  ];
  hostile.forEach((value) => assert.equal(safeOwnPath(value, ORIGIN), ROOT_PATH, JSON.stringify(value)));
});

test('un path propio se conserva con su query y su hash', () => {
  assert.equal(safeOwnPath('/settings?tab=a#b', ORIGIN), '/settings?tab=a#b');
  assert.equal(safeOwnPath(`${ORIGIN}/food`, ORIGIN), '/food');
});

test('un origen inválido no deja pasar nada', () => {
  assert.equal(safeOwnPath('/settings', 'no es una url'), ROOT_PATH);
});
