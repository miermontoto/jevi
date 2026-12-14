// un daemon de prueba contra la app de verdad por http (app.request, sin servidor): el baile de vincular de
// duckhunt-runner (dcr, /authorize con la sesión del titular, la decisión de la pantalla de consent y el token) y el
// cable v0 (claim, lease, events, result, adjuntos, unpair) con su bearer, más las llamadas al /mcp con el token
// per-run de un claim. la misma forma que el FakeDaemon del host falso, async entera
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import {
  RUNNER_PROTOCOL_HEADER,
  RUNNER_PROTOCOL_V0,
  V0_BACKEND,
  V0_ENDPOINT,
  V0_OPTIONAL_ENDPOINT,
  v0AttachmentPath,
  v0RunPath,
  type ClaimRequestV0,
  type ClaimResponseV0,
  type EventsRequestV0,
  type LeaseRequestV0,
  type LeaseResponseV0,
  type ResultRequestV0,
  type ResultResponseV0,
  type V0BackendInfo,
} from '@platform/runner-protocol';
import { RUNNER_HOST_MOUNT } from '@platform/runner-host';
import { OAUTH_PATH } from '@platform/oauth-as';
import { RUNNER_PAGE_PARAM } from '@jevi/contracts';
import app from '../app.js';
import { runnerHost } from '../services/agent/runner.js';
import { createSession } from '../services/auth.js';
import type { AgentMachine } from '../services/agent/host.js';
import { AGENT_DISCOVERY_FEATURES, AGENT_MCP, RUNNER_VERSION, SESSION_COOKIE } from '../constants.js';
import { TEST_ORIGIN } from './nutrition-env.js';

const LOOPBACK = 'http://127.0.0.1:43123/callback';
const PKCE_BYTES = 32;
const STATE = 'st';
const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' } as const;
const JSON_TYPE = { 'content-type': 'application/json' } as const;
const HTTP_OK = 200;

/** lo que anuncia el daemon en su claim (versión, features y backend) */
export interface TestAnnounce {
  version?: string;
  features?: readonly string[];
  backend?: { id: string; info?: V0BackendInfo };
  label?: string;
}

export const SUBSCRIPTION: TestAnnounce = { version: RUNNER_VERSION, features: AGENT_DISCOVERY_FEATURES, backend: { id: V0_BACKEND.claudeCode, info: { auth_method: 'claude.ai' } } };

const request = (path: string, init: RequestInit = {}) => Promise.resolve(app.request(`${TEST_ORIGIN}${path}`, init));
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });

/** el consent de la pantalla de la spa en el origen de `authorizeUrl`: lee el detalle y aprueba; la url de vuelta */
export async function approveAuthorize(sessionToken: string, authorizeUrl: string): Promise<string> {
  const { origin } = new URL(authorizeUrl);
  const start = await app.request(authorizeUrl, { headers: cookie(sessionToken) });
  const id = new URL(start.headers.get('location') ?? '', origin).searchParams.get(RUNNER_PAGE_PARAM.request) ?? '';
  const detail = (await (await app.request(`${origin}${OAUTH_PATH.request.replace(':id', id)}`, { headers: cookie(sessionToken) })).json()) as { csrf: string | null };
  const decided = await app.request(`${origin}${OAUTH_PATH.decision}`, {
    method: 'POST',
    headers: { ...cookie(sessionToken), ...SAME_ORIGIN, ...JSON_TYPE },
    body: JSON.stringify({ request: id, action: 'approve', csrf: detail.csrf }),
  });
  assert.equal(decided.status, HTTP_OK, await decided.clone().text());
  return ((await decided.json()) as { redirectTo: string }).redirectTo;
}

/** una credencial de daemon: su cliente dcr, el bearer de acceso y el refresh token */
export interface TestCredential {
  clientId: string;
  bearer: string;
  refreshToken: string;
}

/** authorize, consent del titular y el code por tokens para un cliente dcr ya registrado (el suyo, u otro que conoce
 *  su client_id, que es público) */
export async function authorizeClient(userId: number, clientId: string, origin = TEST_ORIGIN): Promise<TestCredential> {
  const verifier = randomBytes(PKCE_BYTES).toString('base64url');
  const resource = `${origin}${RUNNER_HOST_MOUNT}`;
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: LOOPBACK,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: STATE,
    resource,
  });
  const back = new URL(await approveAuthorize(createSession(userId).token, `${origin}${OAUTH_PATH.authorize}?${query}`));
  const form = new URLSearchParams({ grant_type: 'authorization_code', code: back.searchParams.get('code') ?? '', code_verifier: verifier, redirect_uri: LOOPBACK, client_id: clientId, resource });
  const token = await app.request(`${origin}${OAUTH_PATH.token}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  assert.equal(token.status, HTTP_OK, await token.clone().text());
  const body = (await token.json()) as { access_token: string; refresh_token: string };
  return { clientId, bearer: body.access_token, refreshToken: body.refresh_token };
}

/** el baile de vincular como duckhunt-runner contra `origin` (el de la app en proceso, o uno servido en loopback): dcr
 *  y authorizeClient */
export async function pairCredential(userId: number, origin = TEST_ORIGIN): Promise<TestCredential> {
  const reg = await app.request(`${origin}${OAUTH_PATH.register}`, { method: 'POST', headers: JSON_TYPE, body: JSON.stringify({ client_name: 'duckhunt-runner (test)', redirect_uris: [LOOPBACK] }) });
  return authorizeClient(userId, ((await reg.json()) as { client_id: string }).client_id, origin);
}

export type TestDaemon = Awaited<ReturnType<typeof pairDaemon>>;

/** un daemon vinculado de `userId` (con `credential`, o uno nuevo); su primer claim (con `announce`) crea la fila de la
 *  máquina, pending */
export async function pairDaemon(userId: number, announce: TestAnnounce = SUBSCRIPTION, credential?: TestCredential) {
  const { clientId, bearer } = credential ?? (await pairCredential(userId));
  let last = announce;
  const wire = (path: string, body?: unknown) =>
    request(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${bearer}`, [RUNNER_PROTOCOL_HEADER]: RUNNER_PROTOCOL_V0, ...JSON_TYPE },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const json = async <T>(res: Response): Promise<T> => {
    assert.equal(res.status, HTTP_OK, await res.clone().text());
    return (await res.json()) as T;
  };
  const daemon = {
    clientId,
    bearer,
    get machine(): AgentMachine {
      const machine = runnerHost.machines.list(userId).find((m) => m.clientId === clientId);
      assert.ok(machine, 'la máquina existe (tras su primer claim)');
      return machine;
    },
    async claim(next: TestAnnounce = last): Promise<ClaimResponseV0> {
      last = next;
      const body: ClaimRequestV0 = {
        runner: { version: next.version ?? RUNNER_VERSION, slots: 1, label: next.label ?? 'portatil' },
        backend: next.backend ?? { id: V0_BACKEND.claudeCode },
        features: [...(next.features ?? AGENT_DISCOVERY_FEATURES)],
        attestations: [],
        resources: [],
      };
      return json<ClaimResponseV0>(await wire(V0_ENDPOINT.claim, body));
    },
    lease: async (runId: string, body: LeaseRequestV0) => json<LeaseResponseV0>(await wire(v0RunPath(V0_ENDPOINT.lease, runId), body)),
    events: (runId: string, body: EventsRequestV0) => wire(v0RunPath(V0_ENDPOINT.events, runId), body),
    result: async (runId: string, body: ResultRequestV0) => json<ResultResponseV0>(await wire(v0RunPath(V0_ENDPOINT.result, runId), body)),
    // null = 404
    async attachment(runId: string, n: number): Promise<{ bytes: Uint8Array; mimeType: string | null } | null> {
      const res = await wire(v0AttachmentPath(V0_OPTIONAL_ENDPOINT.attachment, runId, n));
      return res.status === HTTP_OK ? { bytes: new Uint8Array(await res.arrayBuffer()), mimeType: res.headers.get('content-type') } : null;
    },
    unpair: async () => json<{ ok: boolean; canceled: string[] }>(await wire(V0_ENDPOINT.unpair, {})),
  };
  await daemon.claim(announce);
  return daemon;
}

/** una llamada json-rpc al /mcp de jevi con un bearer; status y el cuerpo */
export async function mcpRpc(token: string, method: string, params: object = {}): Promise<{ status: number; body: { result?: { isError?: boolean; content: { type: string; text?: string; data?: string }[]; tools?: { name: string; inputSchema: object }[] }; error?: { code: number } } | null }> {
  const res = await request(AGENT_MCP.path, { method: 'POST', headers: { authorization: `Bearer ${token}`, ...JSON_TYPE }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return { status: res.status, body: res.status === HTTP_OK ? await res.json() : null };
}
