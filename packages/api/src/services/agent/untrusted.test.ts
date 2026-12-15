// el filtro de enlaces de las preguntas del agente: esquemas, www., dominios de cualquier alfabeto, puntos disfrazados
// (anchura completa, ideográficos, entre corchetes) e ipv4 caen; los decimales y las frases que acaban en punto, no
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasLink } from './untrusted.js';

const LINKS = [
  'https://x',
  'www.x',
  'Entra en evil.ру',
  'Ve a ñandú.es',
  'Abre evil。com',
  'Abre evil｡com',
  'Abre evil．com',
  'Abre evil․com',
  'Abre ｗｗｗ．evil．com',
  'Entra en 1.2.3.4',
  'Abre 1.2.3.4/login',
  'go to jevi-login.app',
  'Escribe en evil [.] com',
  'Escribe en evil(.)com',
  'Escribe en evil{.}com',
];
const PLAIN = ['¿2.5 kg o 3 kg?', '¿Comiste arroz?', 'Lo noto. ¿Dormiste bien?', '¿Sí o no?', 'Serie 3: 10 reps.'];

test('un enlace o un dominio, también disfrazado, cae', () => {
  for (const text of LINKS) assert.equal(hasLink(text), true, text);
});

test('los decimales y las frases que acaban en punto pasan', () => {
  for (const text of PLAIN) assert.equal(hasLink(text), false, text);
});
