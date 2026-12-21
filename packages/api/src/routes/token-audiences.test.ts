// trinquete de audiencias: la cookie de sesión del navegador, el bearer del daemon (audiencia runner, /api/runner) y el
// token per-run de un claim (audiencia mcp, /mcp) no valen fuera de su superficie. /authorize y /token solo dan la del
// runner (una cadena del runner no se canjea por la del mcp), y la metadata del mcp no anuncia servidor de autorización
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, test } from 'node:test';
import { OAUTH_PATH, WELL_KNOWN_PATH } from '@platform/oauth-as';
import { RUNNER_HOST_MOUNT } from '@platform/runner-host';
import { RUNNER_PROTOCOL_HEADER, RUNNER_PROTOCOL_V0, V0_ENDPOINT } from '@platform/runner-protocol';
import app from '../app.js';
import { createSession } from '../services/auth.js';
import { grantAiConsent } from '../testing/agent-env.js';
import { testUser } from '../testing/hevy-env.js';
import { nutritionTestEnv, TEST_ORIGIN } from '../testing/nutrition-env.js';
import { approveAuthorize, authorizeClient, mcpRpc, pairDaemon } from '../testing/runner-daemon.js';
import { AGENT_MCP, HTTP_STATUS, SESSION_COOKIE } from '../constants.js';

const { cleanup } = nutritionTestEnv('jevi-audiences-');
after(cleanup);

const WRITE = { 'sec-fetch-site': 'same-origin' };
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
const LOOPBACK = 'http://127.0.0.1:43123/callback';
const PKCE_BYTES = 32;
const INVALID_TARGET = 'invalid_target';
const MCP_RESOURCE = `${TEST_ORIGIN}${AGENT_MCP.path}`;
const RUNNER_RESOURCE = `${TEST_ORIGIN}${RUNNER_HOST_MOUNT}`;

const at = (path: string, init: RequestInit = {}) => app.request(`${TEST_ORIGIN}${path}`, init);
const asCookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const wireClaim = (bearer: string) =>
  at(V0_ENDPOINT.claim, { method: 'POST', headers: { authorization: `Bearer ${bearer}`, [RUNNER_PROTOCOL_HEADER]: RUNNER_PROTOCOL_V0, 'content-type': 'application/json' }, body: '{}' });
const tokenRequest = (form: Record<string, string>) => at(OAUTH_PATH.token, { method: 'POST', headers: FORM, body: new URLSearchParams(form).toString() });
const errorOf = async (res: Response) => ((await res.json()) as { error?: string }).error;

async function agentUser(sub: string) {
  const user = testUser(sub);
  grantAiConsent(user.userId);
  const daemon = await pairDaemon(user.userId);
  assert.equal((await app.request(`/api/agent/machines/${daemon.machine.id}/confirm`, { method: 'POST', headers: { ...asCookie(user.token), ...WRITE } })).status, HTTP_STATUS.ok);
  return { ...user, daemon };
}

test('cookie de sesión, bearer del daemon y token per-run no se cruzan de superficie', async () => {
  const { userId, token: session, daemon } = await agentUser('audiences');
  assert.equal((await app.request('/api/agent/ping', { method: 'POST', headers: { ...asCookie(session), ...WRITE } })).status, HTTP_STATUS.accepted);
  const { run } = await daemon.claim();
  const perRun = run?.mcpServers[0]?.token ?? '';
  assert.equal((await mcpRpc(perRun, 'tools/list')).status, HTTP_STATUS.ok, 'el token per-run sí entra al mcp');

  assert.equal((await wireClaim(perRun)).status, HTTP_STATUS.unauthorized, 'el per-run en el cable del daemon');
  assert.equal((await mcpRpc(daemon.bearer, 'tools/list')).status, HTTP_STATUS.unauthorized, 'el bearer del daemon en el mcp');
  for (const bearer of [session, createSession(userId).token]) {
    assert.equal((await mcpRpc(bearer, 'tools/list')).status, HTTP_STATUS.unauthorized, 'la sesión del navegador como bearer del mcp');
    assert.equal((await wireClaim(bearer)).status, HTTP_STATUS.unauthorized, 'la sesión del navegador como bearer del cable');
  }
  for (const bearer of [daemon.bearer, perRun]) {
    assert.equal((await app.request('/api/me', { headers: asCookie(bearer) })).status, HTTP_STATUS.unauthorized, 'un bearer como cookie de sesión');
  }
});

test('/authorize y /token solo dan la audiencia del runner: ni un code ni un refresh suyos salen para el mcp', async () => {
  const { userId } = testUser('audiences-oauth');
  const reg = await at(OAUTH_PATH.register, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'audiences', redirect_uris: [LOOPBACK] }) });
  const clientId = ((await reg.json()) as { client_id: string }).client_id;
  const verifier = randomBytes(PKCE_BYTES).toString('base64url');
  const authorize = (resource: string) =>
    `${TEST_ORIGIN}${OAUTH_PATH.authorize}?${new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: LOOPBACK,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      resource,
    })}`;

  const direct = await app.request(authorize(MCP_RESOURCE), { headers: asCookie(createSession(userId).token) });
  assert.deepEqual([direct.status, await errorOf(direct)], [HTTP_STATUS.badRequest, INVALID_TARGET]);

  const code = new URL(await approveAuthorize(createSession(userId).token, authorize(RUNNER_RESOURCE))).searchParams.get('code') ?? '';
  const exchanged = await tokenRequest({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: LOOPBACK, client_id: clientId, resource: MCP_RESOURCE });
  assert.deepEqual([exchanged.status, await errorOf(exchanged)], [HTTP_STATUS.badRequest, INVALID_TARGET]);

  const { refreshToken } = await authorizeClient(userId, clientId);
  const refreshed = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, resource: MCP_RESOURCE });
  assert.deepEqual([refreshed.status, await errorOf(refreshed)], [HTTP_STATUS.badRequest, INVALID_TARGET]);
});

test('la metadata del mcp no anuncia servidor de autorización; la del runner sí', async () => {
  const metadata = async (path: string) => (await (await at(`${WELL_KNOWN_PATH.protectedResource}${path}`)).json()) as { resource: string; authorization_servers?: string[] };
  const mcp = await metadata(AGENT_MCP.path);
  assert.deepEqual([mcp.resource, mcp.authorization_servers], [MCP_RESOURCE, undefined]);
  const runner = await metadata(RUNNER_HOST_MOUNT);
  assert.deepEqual([runner.resource, runner.authorization_servers], [RUNNER_RESOURCE, [TEST_ORIGIN]]);
});
