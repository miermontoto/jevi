// el tope global de POST /api/demo/session: tras nginx sin real_ip, la ip de cada cliente puede ser la del borde de
// cloudflare, así que lo que protege el endpoint es el tope entre todos. lo que el tope por cliente rechaza no lo gasta,
// y pasado el global ni un cliente nuevo abre otra. en su propio proceso: los topes viven en memoria
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { DEMO_PATHS } from '@jevi/contracts';
import app from '../app.js';
import { createUser, markShowcaseUser } from '../queries/users.js';
import { hevyTestEnv } from '../testing/hevy-env.js';
import { DEMO_SESSION_LIMIT, DEMO_SUB, HTTP_STATUS, REAL_IP_HEADER } from '../constants.js';

const { cleanup } = hevyTestEnv('jevi-demo-limit-');
after(cleanup);

const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' };
const OCTET = 256;
const REJECTED_RETRIES = 20;
const ipOf = (n: number) => `10.0.${Math.floor(n / OCTET)}.${n % OCTET}`;
const open = (ip: string) => app.request(DEMO_PATHS.session, { method: 'POST', headers: { ...SAME_ORIGIN, [REAL_IP_HEADER]: ip } });
const statuses = async (ips: readonly string[]) => Promise.all(ips.map(async (ip) => (await open(ip)).status));

test('el tope global para a todos los clientes y el de cada cliente no lo gasta', async () => {
  process.env.DEMO_ENABLED = '1';
  markShowcaseUser(createUser({ sub: DEMO_SUB, email: null, name: DEMO_SUB }).id);
  const { client, global } = DEMO_SESSION_LIMIT;

  const busy = ipOf(0);
  const own = await statuses(Array.from({ length: client.max + REJECTED_RETRIES }, () => busy));
  assert.deepEqual(own.slice(0, client.max), Array(client.max).fill(HTTP_STATUS.noContent));
  assert.deepEqual(own.slice(client.max), Array(REJECTED_RETRIES).fill(HTTP_STATUS.tooManyRequests));

  const others = await statuses(Array.from({ length: global.max - client.max }, (_, i) => ipOf(i + 1)));
  assert.deepEqual(others, Array(global.max - client.max).fill(HTTP_STATUS.noContent), 'lo rechazado por cliente no gastó el global');
  assert.equal((await open(ipOf(global.max + 1))).status, HTTP_STATUS.tooManyRequests, 'pasado el global, ni un cliente nuevo');
});
